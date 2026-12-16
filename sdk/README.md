# Ultima Panel SDKs

This directory contains reusable client libraries for the Ultima Panel HTTPS/JSON license API:

- [`java/`](./java) — `com.ultimapanel:ultima-license-sdk` (Java 8+ / Android, Maven/Gradle)
- [`cpp/`](./cpp) — C++17 CMake package exporting `ultima::license`

Both libraries take the application-specific endpoint, HMAC key, encryption key, and response
public key from runtime configuration. Copy those values from **Ultima Panel → SDK & API → Generic
SDK config**.

Sample integrations live in [`examples/android`](../examples/android) and
[`examples/cpp`](../examples/cpp). The panel's SDK generator still offers standalone single-file
clients as a zero-build-system fallback.

Run `./scripts/check-sdks.sh` (or `--allow-missing` on machines without a JDK/CMake) to compile and
test the libraries and the C++ example.

**Security note:** any HMAC/encryption key embedded in a distributed app can be extracted. These
controls raise the cost of casual tampering; they are not a secret trust boundary.
