import groovy.json.JsonSlurper
import javax.inject.Inject

plugins {
  id("com.android.application")
}

// Version: versionName from package.json, versionCode from the CI run number (-PversionCode=N).
val pkg = JsonSlurper().parse(rootProject.file("../package.json")) as Map<*, *>
val appVersion = pkg["version"] as String
val appVersionCode = (findProperty("versionCode") as String?)?.toIntOrNull()
  ?: System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull()
  ?: 1

// Release signing: a permanent keystore when DIALTV_KEYSTORE points at one (CI decodes it from secrets),
// otherwise the debug key so a first test build still installs (updates then need the same key again).
val keystorePath: String? = System.getenv("DIALTV_KEYSTORE")?.takeIf { it.isNotBlank() && file(it).exists() }

android {
  namespace = "com.dialtv.player"
  compileSdk = 35

  defaultConfig {
    applicationId = "com.dialtv.player"
    minSdk = 23
    targetSdk = 35
    versionCode = appVersionCode
    versionName = appVersion
  }

  signingConfigs {
    if (keystorePath != null) {
      create("release") {
        storeFile = file(keystorePath)
        storePassword = System.getenv("DIALTV_KEYSTORE_PASSWORD")
        keyAlias = System.getenv("DIALTV_KEY_ALIAS")
        keyPassword = System.getenv("DIALTV_KEY_PASSWORD")?.takeIf { it.isNotEmpty() } ?: System.getenv("DIALTV_KEYSTORE_PASSWORD")
      }
    }
  }

  buildTypes {
    getByName("release") {
      isMinifyEnabled = false
      signingConfig = if (keystorePath != null) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
    }
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }

  lint {
    // Sideloaded TV app: don't fail the build on store-only checks (e.g. "missing leanback banner" variants).
    abortOnError = false
    checkReleaseBuilds = false
  }
}

dependencies {
  implementation("androidx.webkit:webkit:1.12.1")
}

/** Copies the built web app (../dist from `npm run build`) into the APK's assets/web/. */
abstract class CopyWebApp @Inject constructor(private val fs: FileSystemOperations) : DefaultTask() {
  @get:InputDirectory
  abstract val distDir: DirectoryProperty

  @get:OutputDirectory
  abstract val outputDir: DirectoryProperty

  @TaskAction
  fun copy() {
    if (!distDir.get().file("index.html").asFile.exists()) {
      throw GradleException("dist/index.html missing: run `npm run build` in the repo root first.")
    }
    fs.sync {
      from(distDir)
      into(outputDir.dir("web"))
      exclude("**/*.map")
    }
  }
}

val copyWebApp = tasks.register<CopyWebApp>("copyWebApp") {
  distDir.set(rootProject.layout.projectDirectory.dir("../dist"))
}

androidComponents {
  onVariants { variant ->
    variant.sources.assets?.addGeneratedSourceDirectory(copyWebApp, CopyWebApp::outputDir)
  }
}
