#pragma once

#if __has_include("secrets.h")
  #include "secrets.h"
  #define USING_EXAMPLE_SECRETS 0
#else
  #include "secrets.example.h"
  #define USING_EXAMPLE_SECRETS 1
#endif

// Add these values to the existing local secrets.h.
#ifndef BLYNK_AUTH_TOKEN
#define BLYNK_AUTH_TOKEN "YOUR_BLYNK_AUTH_TOKEN"
#endif
#ifndef BLYNK_TEMPLATE_ID
#define BLYNK_TEMPLATE_ID "YOUR_BLYNK_TEMPLATE_ID"
#endif
