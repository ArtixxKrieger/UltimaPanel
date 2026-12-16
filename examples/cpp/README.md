# C++ sample

1. Fill the endpoint, application metadata, HMAC key, and response public key in
   [`main.cpp`](./main.cpp) using the values from **Ultima Panel → SDK & API → Generic SDK config**.
2. Configure and build:

   ```bash
   cmake -S examples/cpp -B build/example-cpp -DCMAKE_BUILD_TYPE=Release
   cmake --build build/example-cpp --parallel
   ./build/example-cpp/ultima_example YOUR-LICENSE-KEY stable-device-id
   ```

   Pass `heartbeat` as a third argument to call `heartbeatLicense(...)`.

The example uses `add_subdirectory(../../sdk/cpp ...)` so it builds inside this repository. For a
separate app, install the SDK (`sdk/cpp/README.md`) and use:

```cmake
find_package(UltimaLicense CONFIG REQUIRED)
target_link_libraries(my_app PRIVATE ultima::license)
```
