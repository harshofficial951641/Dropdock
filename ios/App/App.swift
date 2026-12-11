import PhotosUI
import Shared
import SwiftUI

@main struct DropdockApp: App {
  var body: some Scene { WindowGroup { Home() } }
}
struct Home: View {
  @State var choice: PhotosPickerItem?
  @State var photo: Data?
  @State var link = Pairing.saved
  @State var pending: Pairing?
  @State var message = ""
  var body: some View {
    ZStack {
      Color(white: 0.035).ignoresSafeArea()
      if let photo, let link {
        FlickView(data: photo, link: link) {
          self.photo = nil
          choice = nil
        }
      } else {
        VStack(spacing: 24) {
          Text("Dropdock").font(.largeTitle.bold())
          if let link {
            Text(link.name.uppercased()).font(.system(.body, design: .monospaced))
            PhotosPicker(selection: $choice, matching: .images, preferredItemEncoding: .current) {
              Text("Choose a photo").bold().padding().background(Color.white).foregroundStyle(
                .black)
            }
            Button("Forget PC") {
              Pairing.forget()
              self.link = nil
              photo = nil
              choice = nil
            }
          } else {
            Text(
              "Open Dropdock settings on your PC. Choose Connect iPhone for Flick, then scan the code with Camera."
            ).multilineTextAlignment(.center).padding()
          }
          Text(message)
        }.padding()
      }
    }.foregroundStyle(.white).preferredColorScheme(.dark)
      .onOpenURL { url in pending = Pairing(url) }
      .alert(
        "Connect to " + (pending?.name ?? "PC") + "?",
        isPresented: Binding(get: { pending != nil }, set: { if !$0 { pending = nil } })
      ) {
        Button("Cancel", role: .cancel) {}
        Button("Connect") {
          if let p = pending {
            link = p
            message = p.save() ? "" : "Unable to save pairing. Unlock and try again."
          }
        }
      } message: {
        Text("Only connect if you scanned this code on your own computer.")
      }
      .task(id: choice) {
        if let choice {
          do { photo = try await choice.loadTransferable(type: Data.self) } catch {
            message = "Could not load this photo."
          }
        }
      }
  }
}
