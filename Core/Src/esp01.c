/* firmware/Core/Src/esp01.c */
#include "esp01.h"
#include "secrets.h"

#include <stdio.h>
#include <string.h>

#define ESP_RX_BUF_SIZE 1024
#define ESP_TX_BUF_SIZE 384

static UART_HandleTypeDef *esp_uart = NULL;
static char rx_buf[ESP_RX_BUF_SIZE];
static char tx_buf[ESP_TX_BUF_SIZE];

/* Flush stale bytes and clear UART Overrun Error (ORE) flag before new AT command */
static void ESP01_FlushRx(void)
{
    uint8_t dummy;
    __HAL_UART_CLEAR_OREFLAG(esp_uart);
    while (HAL_UART_Receive(esp_uart, &dummy, 1, 5) == HAL_OK) {
        /* discard */
    }
}

/* Read UART until expected token appears, ERROR occurs, or timeout expires */
static bool ESP01_ReadUntil(const char *expected, uint32_t timeout_ms)
{
    uint16_t idx = 0;
    uint32_t start = HAL_GetTick();
    uint8_t ch;

    memset(rx_buf, 0, sizeof(rx_buf));

    while ((HAL_GetTick() - start) < timeout_ms) {
        __HAL_UART_CLEAR_OREFLAG(esp_uart);

        if (HAL_UART_Receive(esp_uart, &ch, 1, 20) == HAL_OK) {
            if (idx < (ESP_RX_BUF_SIZE - 1)) {
                rx_buf[idx++] = (char)ch;
                rx_buf[idx] = '\0';
            }

            /* Check tokens only on line endings or CIPSEND prompt to prevent UART overrun */
            if (ch == '\n' || ch == '>') {
                if (expected != NULL && strstr(rx_buf, expected) != NULL) {
                    return true;
                }
                if (strstr(rx_buf, "\r\nERROR\r\n") != NULL || strstr(rx_buf, "FAIL") != NULL) {
                    return false;
                }
            }
        }
    }

    return (expected != NULL && strstr(rx_buf, expected) != NULL);
}

static bool ESP01_SendCmd(const char *cmd, const char *expected, uint32_t timeout_ms)
{
    ESP01_FlushRx();
    HAL_UART_Transmit(esp_uart, (uint8_t *)cmd, (uint16_t)strlen(cmd), 500);
    return ESP01_ReadUntil(expected, timeout_ms);
}

/* Open TCP socket, send raw HTTP payload, and collect response into rx_buf */
static bool ESP01_HttpTransaction(const char *host, uint16_t port, const char *http_payload, uint32_t resp_timeout_ms)
{
    char cmd[128];

    /* 1. Open TCP connection */
    snprintf(cmd, sizeof(cmd), "AT+CIPSTART=\"TCP\",\"%s\",%u\r\n", host, (unsigned int)port);
    if (!ESP01_SendCmd(cmd, "OK", 4000)) {
        /* If socket was already open, close and retry once */
        ESP01_SendCmd("AT+CIPCLOSE\r\n", "OK", 1000);
        if (!ESP01_SendCmd(cmd, "OK", 4000)) {
            return false;
        }
    }

    /* 2. Request transmit buffer of exact payload length */
    size_t len = strlen(http_payload);
    snprintf(cmd, sizeof(cmd), "AT+CIPSEND=%u\r\n", (unsigned int)len);
    if (!ESP01_SendCmd(cmd, ">", 2000)) {
        ESP01_SendCmd("AT+CIPCLOSE\r\n", "OK", 1000);
        return false;
    }

    /* 3. Transmit HTTP request and wait for server reply / socket close */
    ESP01_FlushRx();
    HAL_UART_Transmit(esp_uart, (uint8_t *)http_payload, (uint16_t)len, 1500);
    ESP01_ReadUntil("CLOSED", resp_timeout_ms);

    return true;
}

bool ESP01_Init(UART_HandleTypeDef *huart)
{
    esp_uart = huart;
    HAL_Delay(1500); /* Wait for ESP-01 boot sequence */

    /* Wake / verify AT responsiveness */
    bool alive = false;
    for (int i = 0; i < 3; i++) {
        if (ESP01_SendCmd("AT\r\n", "OK", 1000)) {
            alive = true;
            break;
        }
        HAL_Delay(300);
    }
    if (!alive) {
        return false;
    }

    ESP01_SendCmd("ATE0\r\n", "OK", 1000);          /* Disable command echo */
    ESP01_SendCmd("AT+CWMODE=1\r\n", "OK", 1500);   /* Station mode */
    ESP01_SendCmd("AT+CIPMUX=0\r\n", "OK", 1000);   /* Single connection mode */

    return ESP01_ConnectWiFi();
}

bool ESP01_ConnectWiFi(void)
{
    char cmd[160];

    /* Check if already associated with an AP and holding an IP */
    if (ESP01_SendCmd("AT+CWJAP?\r\n", WIFI_SSID, 1500)) {
        return true;
    }

    snprintf(cmd, sizeof(cmd), "AT+CWJAP=\"%s\",\"%s\"\r\n", WIFI_SSID, WIFI_PASSWORD);
    return ESP01_SendCmd(cmd, "WIFI GOT IP", 12000);
}

ESP01_SyncResult_t ESP01_SyncState(
    uint8_t pir1,
    uint8_t pir2,
    uint8_t door,
    uint8_t led_d2,
    uint8_t led_d3)
{
    int written = snprintf(
        tx_buf,
        sizeof(tx_buf),
        "POST /hw/sync?key=%s&pir1=%u&pir2=%u&door=%u&d2=%u&d3=%u HTTP/1.1\r\n"
        "Host: %s\r\n"
        "Content-Length: 0\r\n"
        "Connection: close\r\n"
        "\r\n",
        API_DEVICE_KEY,
        (unsigned int)(pir1 ? 1 : 0),
        (unsigned int)(pir2 ? 1 : 0),
        (unsigned int)(door ? 1 : 0),
        (unsigned int)(led_d2 ? 1 : 0),
        (unsigned int)(led_d3 ? 1 : 0),
        API_HOST
    );

    if (written <= 0 || written >= (int)sizeof(tx_buf)) {
        return ESP_SYNC_ERROR;
    }

    if (!ESP01_HttpTransaction(API_HOST, API_PORT, tx_buf, 3500)) {
        return ESP_SYNC_ERROR;
    }

    if (strstr(rx_buf, "STATE:ARM") != NULL) {
        return ESP_SYNC_ARM;
    }
    if (strstr(rx_buf, "STATE:DISARM") != NULL) {
        return ESP_SYNC_DISARM;
    }

    return ESP_SYNC_ERROR;
}

bool ESP01_SendCallMeBotAlert(const char *url_encoded_msg)
{
    if (strlen(CALLMEBOT_USER) == 0 || url_encoded_msg == NULL) {
        return false;
    }

    int written = snprintf(
        tx_buf,
        sizeof(tx_buf),
        "GET /text.php?user=%s&text=%s HTTP/1.1\r\n"
        "Host: api.callmebot.com\r\n"
        "Connection: close\r\n"
        "\r\n",
        CALLMEBOT_USER,
        url_encoded_msg
    );

    if (written <= 0 || written >= (int)sizeof(tx_buf)) {
        return false;
    }

    return ESP01_HttpTransaction("api.callmebot.com", 80, tx_buf, 4000);
}
