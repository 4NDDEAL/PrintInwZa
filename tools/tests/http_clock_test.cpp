#include <assert.h>
#include <stdlib.h>
#include "../../firmware/gateway/http_clock.h"

int main() {
  time_t epoch = 0;
  assert(parseHttpDateUtc("Fri, 20 Nov 2026 04:00:00 GMT", epoch));
  assert(epoch == (time_t)1795147200);
  assert(parseHttpDateUtc("Thu, 29 Feb 2024 00:00:00 GMT", epoch));
  assert(epoch == (time_t)1709164800);
  const char *invalid[] = {
    nullptr, "", "not a date", "Fri, 20 Foo 2026 04:00:00 GMT",
    "Fri, 20 Nov 2026 24:00:00 GMT", "Fri, 20 Nov 2026 04:60:00 GMT",
    "Fri, 20 Nov 2026 04:00:60 GMT", "Fri, 20 Nov 2026 04:00:00 UTC",
    "Fri, 20 Nov 2026 04:00:00 GMT junk", "Mon, 20 Nov 2026 04:00:00 GMT",
    "Fri, 30 Feb 2024 04:00:00 GMT", "Fri, 20 Nov 2023 04:00:00 GMT"
  };
  for (const char *date : invalid) {
    epoch = 42;
    assert(!parseHttpDateUtc(date, epoch));
    assert(epoch == 42);
  }
#if defined(_WIN32)
  _putenv_s("TZ", "GMT-7");
  _tzset();
#else
  setenv("TZ", "Asia/Bangkok", 1);
  tzset();
#endif
  assert(parseHttpDateUtc("Fri, 20 Nov 2026 04:00:00 GMT", epoch));
  assert(epoch == (time_t)1795147200);
  puts("HTTP clock tests passed: UTC, leap date, timezone independence, malformed dates");
}
