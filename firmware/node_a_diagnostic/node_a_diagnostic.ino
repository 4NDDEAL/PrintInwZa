// =============================================================================
// Node A — DS18B20 / OneWire wiring diagnostic
// Upload this instead of node_a, open Serial Monitor @115200.
// Every 3 s it checks: idle line level (pull-up), reset/presence pulse,
// ROM search, CRC, and a temperature read. Also scans other free GPIOs.
// =============================================================================
#include <OneWire.h>
#include <DallasTemperature.h>

#define TEST_PIN 27   // The pin the DATA wire is on now

// Other safe pins to scan in case the wire is on a different pin than you think
static const uint8_t SCAN_PINS[] = {4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 26, 27, 32, 33};

static void checkPin(uint8_t pin, bool verbose)
{
  // 1) Idle level: with a pull-up to 3.3V the line must read HIGH
  pinMode(pin, INPUT);
  delay(2);
  int idle = digitalRead(pin);

  OneWire ow(pin);
  // 2) Reset pulse: returns 1 if at least one device answers with a presence pulse
  uint8_t presence = ow.reset();

  // 3) ROM search
  uint8_t addr[8];
  int found = 0, badCrc = 0;
  ow.reset_search();
  while (ow.search(addr))
  {
    if (OneWire::crc8(addr, 7) != addr[7]) { badCrc++; continue; }
    found++;
    if (verbose)
    {
      Serial.printf("    ROM {0x%02X,0x%02X,0x%02X,0x%02X,0x%02X,0x%02X,0x%02X,0x%02X}%s\n",
                    addr[0], addr[1], addr[2], addr[3], addr[4], addr[5], addr[6], addr[7],
                    addr[0] == 0x28 ? "  (DS18B20)" : "  (not a DS18B20 family code!)");
    }
    if (found > 8) break;
  }

  if (!verbose)
  {
    if (presence || found) Serial.printf("  GPIO%-2u: presence=%u found=%d  <-- something is here!\n", pin, presence, found);
    return;
  }

  Serial.printf("  idle level   : %s\n", idle ? "HIGH (pull-up OK)"
                                              : "LOW  -> no pull-up, or DATA shorted to GND, or VCC/GND reversed");
  Serial.printf("  presence     : %s\n", presence ? "YES (a device answered)"
                                                  : "NO  -> sensor not powered / not connected to this pin");
  Serial.printf("  devices found: %d   bad CRC: %d%s\n", found, badCrc,
                badCrc ? "  -> loose contact / noise / weak pull-up" : "");

  // 4) Temperature read
  if (found)
  {
    DallasTemperature dt(&ow);
    dt.begin();
    dt.requestTemperatures();
    for (int i = 0; i < found; i++)
    {
      float t = dt.getTempCByIndex(i);
      Serial.printf("    [%d] %.2f C%s\n", i, t,
                    t == DEVICE_DISCONNECTED_C ? "  -> read failed"
                    : (t == 85.0f ? "  -> 85 C = power-on value, check VCC" : ""));
    }
  }
}

void setup()
{
  Serial.begin(115200);
  delay(1500);
  Serial.println("\n=== Node A DS18B20 diagnostic ===");
  Serial.println("Wiring: RED->3V3, BLACK->GND, YELLOW->GPIO" + String(TEST_PIN) + ", resistor 3V3<->YELLOW\n");
}

void loop()
{
  Serial.printf("--- GPIO%d (t=%lus) ---\n", TEST_PIN, millis() / 1000);
  checkPin(TEST_PIN, true);

  Serial.println("  scanning other pins...");
  bool any = false;
  for (uint8_t p : SCAN_PINS)
  {
    if (p == TEST_PIN) continue;
    OneWire ow(p);
    pinMode(p, INPUT);
    if (ow.reset()) { any = true; checkPin(p, false); }
  }
  if (!any) Serial.println("  (nothing on other pins)");
  Serial.println();
  delay(3000);
}
