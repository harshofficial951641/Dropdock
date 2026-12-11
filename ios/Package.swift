// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "Dropdock", platforms: [.iOS(.v17)],
  products: [
    .library(name: "Dropdock", targets: ["Dropdock"]), .library(name: "Share", targets: ["Share"]),
  ],
  targets: [
    .target(name: "Shared", path: "Shared"),
    .target(
      name: "Dropdock", dependencies: ["Shared"], path: "App",
      linkerSettings: [
        .unsafeFlags(["-Xlinker", "-headerpad", "-Xlinker", "4000", "-Xlinker", "-adhoc_codesign"])
      ]),
    .target(
      name: "Share", dependencies: ["Shared"], path: "Share",
      linkerSettings: [
        .unsafeFlags([
          "-Xlinker", "-headerpad", "-Xlinker", "4000", "-Xlinker", "-u", "-Xlinker",
          "_OBJC_CLASS_$_DropdockShareController", "-Xlinker", "-adhoc_codesign",
        ])
      ]),
  ], swiftLanguageModes: [.v5])
