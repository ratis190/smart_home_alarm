/* firmware/Core/Inc/secrets.example.h */
#ifndef INC_SECRETS_H_
#define INC_SECRETS_H_

/* Wi-Fi credentials (2.4 GHz network required by ESP-01) */
#define WIFI_SSID           "YOUR_WIFI_SSID"
#define WIFI_PASSWORD       "YOUR_WIFI_PASSWORD"

/* Flask Relay Server (PythonAnywhere domain WITHOUT http:// prefix) */
#define API_HOST            "your-username.pythonanywhere.com"
#define API_PORT            80
#define API_DEVICE_KEY      "change-this-to-a-strong-random-key"

/* Optional: CallMeBot Telegram username (e.g. "@yourusername").
 * Leave as "" to disable direct Telegram alerts from STM32. */
#define CALLMEBOT_USER      ""

#endif /* INC_SECRETS_H_ */
