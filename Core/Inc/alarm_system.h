/* firmware/Core/Inc/alarm_system.h */
#ifndef INC_ALARM_SYSTEM_H_
#define INC_ALARM_SYSTEM_H_

#include "stm32l4xx_hal.h"
#include <stdbool.h>
#include <stdint.h>

/* Hardware Pin Mapping (STM32L476RGT6 Custom PCB) */
#define PIR1_PORT       GPIOC
#define PIR1_PIN        GPIO_PIN_7   /* Room 1 PIR (1 = motion) */

#define PIR2_PORT       GPIOC
#define PIR2_PIN        GPIO_PIN_0   /* Room 2 PIR (1 = motion) */

#define DOOR_PORT       GPIOA
#define DOOR_PIN        GPIO_PIN_0   /* Inter-room Reed Switch (1 = open, 0 = closed) */

#define LED_D2_PORT     GPIOA
#define LED_D2_PIN      GPIO_PIN_7   /* Yellow LED: ON when ARMED */

#define LED_D3_PORT     GPIOA
#define LED_D3_PIN      GPIO_PIN_6   /* Green LED:  ON when DISARMED */

/* Timing configuration */
#define SYNC_INTERVAL_MS        2500U
#define DOOR_DEBOUNCE_MS        60U
#define ALERT_COOLDOWN_MS       15000U
#define WIFI_RETRY_THRESHOLD    3U

void AlarmSystem_Init(UART_HandleTypeDef *esp_uart);
void AlarmSystem_Task(void);

#endif /* INC_ALARM_SYSTEM_H_ */
