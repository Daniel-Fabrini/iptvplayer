import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Release signing is read from keystore.properties (never committed). Without it the release APK is unsigned.
val keystoreProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

// Release channel (see docs/store/billing.md): "closed" or "production". Anything else fails the build.
val nexusChannel = (findProperty("nexusChannel") as String?)?.trim() ?: "closed"
val nexusTrialUrl = (findProperty("nexusTrialUrl") as String?)?.trim() ?: ""
require(nexusTrialUrl.isEmpty() || nexusTrialUrl.startsWith("https://")) { "nexusTrialUrl must be empty or https://" }
// Play licence PUBLIC key (Play Console → Monetization setup → Licensing), base64. Not a secret. When set,
// purchase signatures are verified (PurchaseSignature); empty turns verification off. See docs/store/billing.md.
val nexusPlayLicenseKey = (findProperty("nexusPlayLicenseKey") as String?)?.replace(Regex("\\s"), "") ?: ""
require(nexusPlayLicenseKey.isEmpty() || Regex("^[A-Za-z0-9+/]{200,}={0,2}$").matches(nexusPlayLicenseKey)) { "nexusPlayLicenseKey must be the base64 RSA public key from Play Console" }
require(nexusChannel == "closed" || nexusChannel == "production") { "nexusChannel must be \"closed\" or \"production\", got \"$nexusChannel\"" }
// OpenSubtitles.com API key for the player's online subtitles: from the environment only — the CI secret
// OPENSUBTITLES_API_KEY, given to the steps that build the APKs / bundles (.github/workflows/ci.yml). Never in git and
// never printed. Absent (local builds, forks, pull requests from forks) or malformed: empty, and the app hides the feature.
// It stays native (BuildConfig): the web layer only learns whether the feature is available (NexusBridge.subtitlesAvailable).
val openSubtitlesKey = (System.getenv("OPENSUBTITLES_API_KEY") ?: "").trim().let { key ->
    if (key.isEmpty() || Regex("^[A-Za-z0-9_-]{8,128}$").matches(key)) key
    else { logger.warn("OPENSUBTITLES_API_KEY ignored (unexpected characters): online subtitles are off in this build."); "" }
}
// football-data.org API key for the Sports hub's official football data (fixtures, scores, tables, crests): from the
// environment only, like the OpenSubtitles key — the CI secret FOOTBALL_DATA_API_KEY, given to the steps that build the
// APKs / bundles. Never in git and never printed. Absent or malformed: empty, and the app hides the feature. It stays
// native (BuildConfig): the web layer only learns whether the feature is available (NexusBridge.footballDataAvailable).
val footballDataKey = (System.getenv("FOOTBALL_DATA_API_KEY") ?: "").trim().let { key ->
    if (key.isEmpty() || Regex("^[A-Za-z0-9]{16,64}$").matches(key)) key
    else { logger.warn("FOOTBALL_DATA_API_KEY ignored (unexpected characters): official football data is off in this build."); "" }
}
// Player layout renders (src/testRender: PlayerLayoutRenderTest, Robolectric native graphics), CI only, with
// -PnexusRenders. Without the property none of it is compiled, resolved or run; with it, it is still test code only
// and never reaches an APK or bundle.
val nexusRenders = project.hasProperty("nexusRenders")

android {
    namespace = "app.nexus.player"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.nexus.player"
        minSdk = 24
        targetSdk = 36
        versionCode = 54
        versionName = "1.5.1"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "NEXUS_CHANNEL", "\"$nexusChannel\"")
        buildConfigField("String", "NEXUS_TRIAL_URL", "\"$nexusTrialUrl\"")
        buildConfigField("String", "NEXUS_PLAY_LICENSE_KEY", "\"$nexusPlayLicenseKey\"")
        buildConfigField("String", "OPENSUBTITLES_API_KEY", "\"$openSubtitlesKey\"")
        buildConfigField("String", "FOOTBALL_DATA_API_KEY", "\"$footballDataKey\"")
    }

    signingConfigs {
        // CI only: a stable *debug* key kept in the GitHub Actions cache (never in git), so each new debug
        // APK installs over the previous one. Locally the standard ~/.android/debug.keystore is used.
        System.getenv("NEXUS_DEBUG_KEYSTORE")?.let { path ->
            if (file(path).exists()) getByName("debug") {
                storeFile = file(path)
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
        if (keystoreProps.isNotEmpty()) {
            create("release") {
                storeFile = file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    testOptions {
        unitTests.all {
            it.testLogging { events("passed", "skipped", "failed"); showStandardStreams = false }
            if (nexusRenders) it.systemProperty("nexus.renders.dir", project.layout.buildDirectory.dir("outputs/player-renders").get().asFile.absolutePath)
        }
        if (nexusRenders) unitTests.isIncludeAndroidResources = true
    }
    if (nexusRenders) sourceSets.getByName("test").java.srcDir("src/testRender/java")
    buildFeatures { buildConfig = true }
    lint { abortOnError = true } // lint errors fail the build; warnings are reported (CI artifact)
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

// The approved NEXUS UI is the React build (apps/mobile/dist), bundled as local assets
// and served through WebViewAssetLoader. Build it first: `npm run build` at the repo root.
val webDist = rootProject.file("../mobile/dist")
val copyWebUi by tasks.registering(Copy::class) {
    from(webDist)
    into(layout.projectDirectory.dir("src/main/assets/www"))
    doFirst {
        check(webDist.resolve("index.html").exists()) { "Missing ${webDist}/index.html — run `npm run build` at the repository root first." }
    }
}
tasks.named("preBuild") { dependsOn(copyWebUi) }

val media3 = "1.8.0"
dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.media3:media3-exoplayer:$media3")
    implementation("androidx.media3:media3-exoplayer-hls:$media3")
    implementation("androidx.media3:media3-exoplayer-dash:$media3")
    implementation("androidx.media3:media3-ui:$media3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.android.billingclient:billing-ktx:8.0.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
    if (nexusRenders) {
        testImplementation("org.robolectric:robolectric:4.16")
        testImplementation("androidx.test:core:1.6.1")
    }
}
