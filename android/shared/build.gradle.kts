import org.jetbrains.kotlin.gradle.targets.native.tasks.KotlinNativeTest
import org.jetbrains.kotlin.gradle.tasks.KotlinNativeCompile
import org.jetbrains.kotlin.gradle.tasks.KotlinNativeLink
import org.jlleitschuh.gradle.ktlint.KtlintExtension

plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.android.kmp.library)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.room)
}

kotlin {
    compilerOptions {
        freeCompilerArgs.add("-Xexpect-actual-classes")
    }

    android {
        namespace = "app.quik.shared"
        compileSdk = 37
        minSdk = 26
        withHostTest {
            isIncludeAndroidResources = true
        }
    }

    // No iOS app yet: these targets exist so that an Android or JVM API in commonMain fails the build.
    iosArm64()
    iosSimulatorArm64()

    sourceSets {
        commonMain.dependencies {
            implementation(libs.coroutines.core)
            implementation(libs.serialization.json)
            implementation(libs.datetime)
            api(libs.room.runtime)
            implementation(libs.sqlite.bundled)
            implementation(libs.ktor.client.core)
        }
        androidMain.dependencies {
            implementation(libs.ktor.client.okhttp)
        }
        commonTest.dependencies {
            implementation(kotlin("test"))
            implementation(libs.coroutines.test)
            implementation(libs.ktor.client.mock)
        }
        getByName("androidHostTest").dependencies {
            implementation(libs.junit)
            implementation(libs.robolectric)
            implementation(libs.androidx.test.core)
            implementation(libs.sqlite.framework)
        }
    }
}

room {
    schemaDirectory("$projectDir/schemas")
}

// The iOS source sets include what KSP generates for Room; ktlint checks only the code written by hand.
configure<KtlintExtension> {
    filter {
        exclude { it.file.path.contains("/build/generated/") }
    }
}

dependencies {
    add("kspAndroid", libs.room.compiler)
    add("kspIosArm64", libs.room.compiler)
    add("kspIosSimulatorArm64", libs.room.compiler)
}

// Compiling the iOS targets to klibs needs no Xcode, so `check` always does it for main and test code.
// Linking and running the iOS tests needs the iOS SDK that Xcode ships: those tasks run only where it is installed.
val iosSdkInstalled =
    providers
        .exec {
            commandLine("sh", "-c", "xcrun --sdk iphonesimulator --show-sdk-path >/dev/null 2>&1")
            isIgnoreExitValue = true
        }.result
        .map { it.exitValue == 0 }

tasks.named("check") {
    dependsOn(tasks.withType<KotlinNativeCompile>())
}
tasks.withType<KotlinNativeLink>().configureEach {
    val installed = iosSdkInstalled
    onlyIf("the iOS SDK of Xcode is installed") { installed.get() }
}
tasks.withType<KotlinNativeTest>().configureEach {
    val installed = iosSdkInstalled
    onlyIf("the iOS SDK of Xcode is installed") { installed.get() }
}

// Robolectric downloads Android jars while tests run: hand the build's proxy and Maven local settings to the test JVM.
tasks.withType<Test>().configureEach {
    val forwarded =
        listOf("http", "https").flatMap { scheme ->
            listOf("proxyHost", "proxyPort", "proxyUser", "proxyPassword", "nonProxyHosts").map { "$scheme.$it" }
        } + listOf("jdk.http.auth.tunneling.disabledSchemes", "jdk.http.auth.proxying.disabledSchemes", "maven.repo.local")
    forwarded.forEach { key -> System.getProperty(key)?.let { systemProperty(key, it) } }
}
