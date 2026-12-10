import Foundation
import UIKit

@objc(Brightness)
class Brightness: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool { true }

  @objc func getBrightness(_ resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
    resolve(Double(UIScreen.main.brightness))
  }

  @objc func setBrightness(_ level: Double) {
    DispatchQueue.main.async { UIScreen.main.brightness = CGFloat(level) }
  }
}
