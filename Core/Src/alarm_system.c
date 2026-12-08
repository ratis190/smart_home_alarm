/* firmware/Core/Src/alarm_system.c */
#include "alarm_system.h"
#include "esp01.h"

typedef struct {
    bool armed;
    uint8_t pir1;
    uint8_t pir2;
    uint8_t door;
    uint8_t led_d2;
    uint8_t led_d3;

    /* Debounce tracking for magnetic reed switch (PA0) */
    uint8_t door_raw_prev;
    uint32_t door_last_change_ms;

    /* Sync & alert pacing */
    uint32_t last_sync_ms;
    uint32_t last_alert_ms;
    uint8_t consecutive_errors;
    bool force_sync;
} AlarmState_t;

static AlarmState_t sys;

/* Enforce mutually exclusive steady-state LEDs (D2 Yellow vs D3 Green) */
static void AlarmSystem_ApplyLeds(bool armed)
{
    sys.armed = armed;

    if (armed) {
        HAL_GPIO_WritePin(LED_D2_PORT, LED_D2_PIN, GPIO_PIN_SET);   /* D2 Yellow ON */
        HAL_GPIO_WritePin(LED_D3_PORT, LED_D3_PIN, GPIO_PIN_RESET); /* D3 Green OFF */
        sys.led_d2 = 1;
        sys.led_d3 = 0;
    } else {
        HAL_GPIO_WritePin(LED_D2_PORT, LED_D2_PIN, GPIO_PIN_RESET); /* D2 Yellow OFF */
        HAL_GPIO_WritePin(LED_D3_PORT, LED_D3_PIN, GPIO_PIN_SET);   /* D3 Green ON */
        sys.led_d2 = 0;
        sys.led_d3 = 1;
    }
}

static uint8_t ReadPinBit(GPIO_TypeDef *port, uint16_t pin)
{
    return (HAL_GPIO_ReadPin(port, pin) == GPIO_PIN_SET) ? 1U : 0U;
}

static void AlarmSystem_ReadSensors(void)
{
    uint32_t now = HAL_GetTick();

    uint8_t new_pir1 = ReadPinBit(PIR1_PORT, PIR1_PIN);
    uint8_t new_pir2 = ReadPinBit(PIR2_PORT, PIR2_PIN);
    uint8_t raw_door = ReadPinBit(DOOR_PORT, DOOR_PIN);

    /* Software debounce for mechanical reed switch */
    if (raw_door != sys.door_raw_prev) {
        sys.door_raw_prev = raw_door;
        sys.door_last_change_ms = now;
    }

    uint8_t new_door = sys.door;
    if ((now - sys.door_last_change_ms) >= DOOR_DEBOUNCE_MS) {
        new_door = raw_door;
    }

    /* Detect rising edges for optional direct Telegram alert while ARMED */
    const char *breach_msg = NULL;
    if (sys.armed) {
        if (new_pir1 == 1 && sys.pir1 == 0) {
            breach_msg = "ALARM:+Motion+in+Room+1+(PIR1)";
        } else if (new_pir2 == 1 && sys.pir2 == 0) {
            breach_msg = "ALARM:+Motion+in+Room+2+(PIR2)";
        } else if (new_door == 1 && sys.door == 0) {
            breach_msg = "ALARM:+Inter-room+door+opened+(PA0)";
        }
    }

    /* Trigger immediate cloud sync whenever any sensor changes state */
    if (new_pir1 != sys.pir1 || new_pir2 != sys.pir2 || new_door != sys.door) {
        sys.pir1 = new_pir1;
        sys.pir2 = new_pir2;
        sys.door = new_door;
        sys.force_sync = true;
    }

    /* Send optional CallMeBot alert with cooldown protection */
    if (breach_msg != NULL && (now - sys.last_alert_ms) >= ALERT_COOLDOWN_MS) {
        if (ESP01_SendCallMeBotAlert(breach_msg)) {
            sys.last_alert_ms = HAL_GetTick();
        }
    }
}

void AlarmSystem_Init(UART_HandleTypeDef *esp_uart)
{
    sys.pir1 = ReadPinBit(PIR1_PORT, PIR1_PIN);
    sys.pir2 = ReadPinBit(PIR2_PORT, PIR2_PIN);
    sys.door = ReadPinBit(DOOR_PORT, DOOR_PIN);
    sys.door_raw_prev = sys.door;
    sys.door_last_change_ms = HAL_GetTick();
    sys.last_sync_ms = 0;
    sys.last_alert_ms = 0;
    sys.consecutive_errors = 0;
    sys.force_sync = true;

    /* Safe power-on default: DISARMED (D3 Green ON, D2 Yellow OFF) */
    AlarmSystem_ApplyLeds(false);

    /* Initialize ESP-01 and join Wi-Fi */
    ESP01_Init(esp_uart);
}

void AlarmSystem_Task(void)
{
    AlarmSystem_ReadSensors();

    uint32_t now = HAL_GetTick();
    if (!sys.force_sync && (now - sys.last_sync_ms) < SYNC_INTERVAL_MS) {
        return;
    }

    sys.force_sync = false;
    sys.last_sync_ms = now;

    ESP01_SyncResult_t res = ESP01_SyncState(
        sys.pir1,
        sys.pir2,
        sys.door,
        sys.led_d2,
        sys.led_d3
    );

    if (res == ESP_SYNC_ARM) {
        sys.consecutive_errors = 0;
        if (!sys.armed) {
            AlarmSystem_ApplyLeds(true);
            /* Immediately report updated LED state (d2=1, d3=0) back to dashboard */
            sys.force_sync = true;
        }
    } else if (res == ESP_SYNC_DISARM) {
        sys.consecutive_errors = 0;
        if (sys.armed) {
            AlarmSystem_ApplyLeds(false);
            /* Immediately report updated LED state (d2=0, d3=1) back to dashboard */
            sys.force_sync = true;
        }
    } else {
        sys.consecutive_errors++;
        if (sys.consecutive_errors >= WIFI_RETRY_THRESHOLD) {
            sys.consecutive_errors = 0;
            ESP01_ConnectWiFi();
        }
    }
}
