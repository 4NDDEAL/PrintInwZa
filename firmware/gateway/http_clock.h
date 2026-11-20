#pragma once

#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <time.h>

// Parse an IMF-fixdate Date header as UTC regardless of the configured local TZ.
// Only dates in the supported operating range are accepted; output is unchanged on error.
inline bool parseHttpDateUtc(const char *value, time_t &epochSeconds) {
  if (!value || strlen(value) != 29) return false;
  char weekday[4] = {}, month[4] = {}, zone[4] = {}, extra = 0;
  int day = 0, year = 0, hour = 0, minute = 0, second = 0;
  if (sscanf(value, "%3s, %d %3s %d %d:%d:%d %3s %c", weekday, &day, month,
             &year, &hour, &minute, &second, zone, &extra) != 8) return false;
  if (strcmp(zone, "GMT") != 0 || year < 2024 || year > 2099 ||
      day < 1 || day > 31 || hour < 0 || hour > 23 ||
      minute < 0 || minute > 59 || second < 0 || second > 59) return false;
  const char *months[] = {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
  const char *weekdays[] = {"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"};
  int monthIndex = -1, weekdayIndex = -1;
  for (int i = 0; i < 12; ++i) if (strcmp(month, months[i]) == 0) monthIndex = i;
  for (int i = 0; i < 7; ++i) if (strcmp(weekday, weekdays[i]) == 0) weekdayIndex = i;
  if (monthIndex < 0 || weekdayIndex < 0) return false;
  // ESP32's newlib does not expose timegm(). Calendar arithmetic also avoids
  // mktime() interpreting the header in the configured Asia/Bangkok timezone.
  const auto leap = [](int y) { return y % 4 == 0 && (y % 100 != 0 || y % 400 == 0); };
  const int monthDays[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (day > monthDays[monthIndex] + (monthIndex == 1 && leap(year) ? 1 : 0)) return false;
  int64_t days = 0;
  for (int y = 1970; y < year; ++y) days += leap(y) ? 366 : 365;
  for (int m = 0; m < monthIndex; ++m) days += monthDays[m] + (m == 1 && leap(year) ? 1 : 0);
  days += day - 1;
  if ((days + 4) % 7 != weekdayIndex) return false; // 1970-01-01 was Thursday.
  const int64_t seconds = days * 86400 + hour * 3600 + minute * 60 + second;
  const time_t result = (time_t)seconds;
  if ((int64_t)result != seconds) return false;
  epochSeconds = result;
  return true;
}
