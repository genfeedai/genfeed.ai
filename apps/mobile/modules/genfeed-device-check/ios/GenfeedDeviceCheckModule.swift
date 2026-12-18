import DeviceCheck
import ExpoModulesCore
import UIKit

public class GenfeedDeviceCheckModule: Module {
  public func definition() -> ModuleDefinition {
    Name("GenfeedDeviceCheck")
    AsyncFunction("token") { (promise: Promise) in
      guard UIDevice.current.userInterfaceIdiom == .phone, DCDevice.current.isSupported else {
        promise.resolve(nil)
        return
      }
      DCDevice.current.generateToken { data, error in
        if let data {
          promise.resolve(data.base64EncodedString())
        } else {
          promise.reject("ERR_DEVICE_CHECK", "Unable to verify this iPhone.")
        }
      }
    }.runOnQueue(.main)
  }
}
