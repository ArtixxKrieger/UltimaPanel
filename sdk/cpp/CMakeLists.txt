cmake_minimum_required(VERSION 3.16)
project(UltimaLicense VERSION 1.0.0 LANGUAGES CXX)

include(GNUInstallDirs)
include(CMakePackageConfigHelpers)

option(ULTIMA_LICENSE_BUILD_TESTS "Build Ultima License C++ tests" OFF)

find_package(CURL REQUIRED)
find_package(OpenSSL REQUIRED)
find_package(nlohmann_json 3.2.0 REQUIRED)

add_library(ultima_license src/license_client.cpp)
add_library(ultima::license ALIAS ultima_license)
set_target_properties(ultima_license PROPERTIES EXPORT_NAME license)

target_compile_features(ultima_license PUBLIC cxx_std_17)
target_include_directories(ultima_license
  PUBLIC
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    $<INSTALL_INTERFACE:${CMAKE_INSTALL_INCLUDEDIR}>
)
target_link_libraries(ultima_license
  PUBLIC
    CURL::libcurl
    OpenSSL::Crypto
    nlohmann_json::nlohmann_json
)

if(ULTIMA_LICENSE_BUILD_TESTS)
  enable_testing()
  add_executable(ultima_license_tests tests/license_client_test.cpp)
  target_link_libraries(ultima_license_tests PRIVATE ultima::license)
  add_test(NAME ultima_license_tests COMMAND ultima_license_tests)
endif()

install(TARGETS ultima_license
  EXPORT UltimaLicenseTargets
  ARCHIVE DESTINATION ${CMAKE_INSTALL_LIBDIR}
  LIBRARY DESTINATION ${CMAKE_INSTALL_LIBDIR}
  RUNTIME DESTINATION ${CMAKE_INSTALL_BINDIR}
  INCLUDES DESTINATION ${CMAKE_INSTALL_INCLUDEDIR}
)
install(DIRECTORY include/ DESTINATION ${CMAKE_INSTALL_INCLUDEDIR})
install(EXPORT UltimaLicenseTargets
  NAMESPACE ultima::
  DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/UltimaLicense
  FILE UltimaLicenseTargets.cmake
)

configure_package_config_file(
  cmake/UltimaLicenseConfig.cmake.in
  "${CMAKE_CURRENT_BINARY_DIR}/UltimaLicenseConfig.cmake"
  INSTALL_DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/UltimaLicense
)
write_basic_package_version_file(
  "${CMAKE_CURRENT_BINARY_DIR}/UltimaLicenseConfigVersion.cmake"
  VERSION ${PROJECT_VERSION}
  COMPATIBILITY SameMajorVersion
)
install(FILES
  "${CMAKE_CURRENT_BINARY_DIR}/UltimaLicenseConfig.cmake"
  "${CMAKE_CURRENT_BINARY_DIR}/UltimaLicenseConfigVersion.cmake"
  DESTINATION ${CMAKE_INSTALL_LIBDIR}/cmake/UltimaLicense
)
