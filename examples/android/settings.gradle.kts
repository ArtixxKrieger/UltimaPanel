import org.gradle.api.initialization.resolve.RepositoriesMode

pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // Publish sdk/java locally with `mvn -q -DskipTests install`, or configure the GitHub Packages Maven repo.
        mavenLocal()
    }
}

rootProject.name = "UltimaLicenseExample"
include(":app")
