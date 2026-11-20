#include <Arduino.h>
#include <Wire.h>

static void inspectAddress(uint8_t address) {
  Wire.beginTransmission(address);
  uint8_t status = Wire.endTransmission();
  if (status != 0) return;
  Serial.printf("I2C device responds at 0x%02X\n", address);
  if (address != 0x68 && address != 0x69) return;

  Wire.beginTransmission(address);
  Wire.write(0x75);  // WHO_AM_I
  status = Wire.endTransmission(false);
  if (status != 0) {
    Serial.printf("  WHO_AM_I register selection failed: %u\n", status);
    return;
  }
  if (Wire.requestFrom(address, (uint8_t)1) != 1) {
    Serial.println("  WHO_AM_I read failed");
    return;
  }
  Serial.printf("  WHO_AM_I = 0x%02X (Adafruit MPU6050 expects 0x68)\n", Wire.read());
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  Wire.setTimeOut(50);
}

void loop() {
  Serial.println("\n--- I2C scan: SDA=21 SCL=22 ---");
  for (uint8_t address = 1; address < 127; ++address) inspectAddress(address);
  Serial.printf("Pin levels after scan: SDA=%d SCL=%d\n", digitalRead(21), digitalRead(22));
  Serial.println("--- scan complete; repeating in 5 seconds ---");
  delay(5000);
}
