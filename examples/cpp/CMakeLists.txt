cmake_minimum_required(VERSION 3.16)
project(UltimaLicenseExample LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Local build-tree usage. After installing the SDK you can instead use:
#   find_package(UltimaLicense CONFIG REQUIRED)
#   target_link_libraries(ultima_example PRIVATE ultima::license)
set(ULTIMA_LICENSE_BUILD_TESTS OFF CACHE BOOL "" FORCE)
add_subdirectory(../../sdk/cpp ultima_license)

add_executable(ultima_example main.cpp)
target_link_libraries(ultima_example PRIVATE ultima::license)
