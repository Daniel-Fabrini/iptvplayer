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
require(nexusChannel == "closed" || nexusChannel == "production") { "nexusChannel must be \"closed\" or \"production\", got \"$nexusChannel\"" }

android {
    namespace = "app.nexus.player"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.nexus.player"
        minSdk = 24
        targetSdk = 36
        versionCode = 41
        versionName = "1.1.4"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "NEXUS_CHANNEL", "\"$nexusChannel\"")
        buildConfigField("String", "NEXUS_TRIAL_URL", "\"$nexusTrialUrl\"")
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
        unitTests.all { it.testLogging { events("passed", "skipped", "failed"); showStandardStreams = false } }
    }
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
}
