// Dial TV for Fire TV / Android TV: a WebView shell around the same web app (dist/) as the other versions.
// Built on GitHub (.github/workflows/android.yml): npm run build, then gradle -p android assembleRelease.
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
  }
}
rootProject.name = "DialTV"
include(":app")
