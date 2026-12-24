import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
}

android {
  namespace = "jp.local.oekaki.kami"
  compileSdk = 36
  defaultConfig {
    applicationId = "jp.local.oekaki.kami"
    minSdk = 26
    targetSdk = 36
    versionCode = 1
    versionName = "0.1.0"
  }
  buildTypes {
    release {
      isMinifyEnabled = true
      isShrinkResources = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
      // 公開用の署名の鍵ができるまでは、試し用（別のアプリとして入る。公開版を入れるときに消せばよい）
      applicationIdSuffix = ".test"
      versionNameSuffix = "-test"
      signingConfig = signingConfigs.getByName("debug")
    }
  }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
}
kotlin { compilerOptions { jvmTarget = JvmTarget.JVM_17 } }

dependencies {
  implementation("androidx.activity:activity-ktx:1.10.1")
  implementation("androidx.webkit:webkit:1.14.0")
  implementation("com.google.android.gms:play-services-mlkit-document-scanner:16.0.0")
  testImplementation("junit:junit:4.13.2")
  testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
  testImplementation("org.json:json:20240303")
}

// 画面は PC 版と同じ src/ のファイルを使う。phone.html と、そこから読み込んでいるものだけを APK に入れる
val page = file("../../src/phone.html")
val copyPage = tasks.register<Sync>("copyPage") {
  inputs.file(page)
  val used = Regex("""(?:src|href)="([^"]+)"""").findAll(page.readText()).map { it.groupValues[1] }.toList()
  from(page.parentFile) { include(used + page.name) }
  into(layout.buildDirectory.dir("page/app"))
}
android.sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("page"))
tasks.named("preBuild") { dependsOn(copyPage) }
