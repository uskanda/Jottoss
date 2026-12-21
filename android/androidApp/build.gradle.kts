plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
}

// Debug builds only: `scripts/webhook-sink/make-cert.sh` writes a development CA and a network security config that
// trusts it into this git-ignored directory. Without it the debug build trusts the system CAs only, as release does.
val devCaRes = file("src/debugLocal/res")

android {
    namespace = "app.quik"
    compileSdk = 37

    defaultConfig {
        applicationId = "app.quik"
        minSdk = 26
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        debug {
            manifestPlaceholders["networkSecurityConfig"] =
                if (devCaRes.isDirectory) "@xml/dev_ca_network_security_config" else "@xml/debug_network_security_config"
        }
    }

    sourceSets {
        if (devCaRes.isDirectory) getByName("debug").res.srcDir(devCaRes)
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
    }

    buildFeatures {
        compose = true
    }

    lint {
        warningsAsErrors = false
        abortOnError = true
        checkDependencies = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(project(":shared"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.compose.runtime)
    implementation(libs.compose.foundation)
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.coroutines.core)
    implementation(libs.glance.appwidget)
    implementation(libs.work.runtime)
    implementation(libs.coil.compose)
    implementation(libs.serialization.json)
    implementation(libs.ktor.client.core)
    implementation(libs.ktor.client.okhttp)
    implementation(libs.play.services.auth)

    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.work.testing)
    testImplementation(libs.coroutines.test)
}
