/* firmware/Core/Inc/esp01.h */
#ifndef INC_ESP01_H_
#define INC_ESP01_H_

#include "stm32l4xx_hal.h"
#include <stdbool.h>
#include <stdint.h>

typedef enum {
    ESP_SYNC_ERROR = 0,
    ESP_SYNC_ARM,
    ESP_SYNC_DISARM
} ESP01_SyncResult_t;

bool ESP01_Init(UART_HandleTypeDef *huart);
bool ESP01_ConnectWiFi(void);

ESP01_SyncResult_t ESP01_SyncState(
    uint8_t pir1,
    uint8_t pir2,
    uint8_t door,
    uint8_t led_d2,
    uint8_t led_d3
);

bool ESP01_SendCallMeBotAlert(const char *url_encoded_msg);

#endif /* INC_ESP01_H_ */
