import Foundation
import Security

enum Keychain {
    static func set(_ value: String, for key: String) {
        let data = Data(value.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: key
        ]
        SecItemDelete(query as CFDictionary)
        if value.isEmpty { return }
        var add = query
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(add as CFDictionary, nil)
    }

    static func get(_ key: String) -> String {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return "" }
        return String(decoding: data, as: UTF8.self)
    }
}

enum Settings {
    static var byyKey: String { Keychain.get("byyKey") }
    static var token01Key: String { Keychain.get("token01Key") }
    static var textModel: String {
        let v = UserDefaults.standard.string(forKey: "textModel") ?? ""
        return v.isEmpty ? "deepseek-v4-flash" : v
    }
    static var textBase: String {
        let v = UserDefaults.standard.string(forKey: "textBase") ?? ""
        return v.isEmpty ? "https://www.token01.net/v1" : v
    }
    static var byyBase: String {
        let v = UserDefaults.standard.string(forKey: "byyBase") ?? ""
        return v.isEmpty ? "https://byy.jj.link" : v
    }
}
