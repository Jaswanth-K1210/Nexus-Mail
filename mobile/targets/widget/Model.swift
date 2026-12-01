import Foundation
import WidgetKit

// Same App Group and keys the app writes in src/storage.ts.
private let appGroup = "group.com.nexusmail.shared"
private let tokenKey = "widget_device_token"
private let apiURLKey = "widget_api_url"
private let cacheKey = "widget_cache"

struct Important: Codable, Identifiable {
  let id: String
  let sender: String?
  let summary: String
  let reason: String
  let link: String
}

struct Category: Codable, Identifiable {
  let key: String
  let label: String
  let unread: Int
  var id: String { key }
}

struct TaskItem: Codable, Identifiable {
  let id: String
  let task: String
  let deadline: String?
  let deadline_text: String?
  let priority: String
  let link: String
}

struct Payload: Codable {
  let generated_at: String
  var important: [Important]
  var categories: [Category]
  var tasks: [TaskItem]
}

enum WidgetState {
  case signedOut
  case offline  // never fetched successfully
  case ok(Payload, updatedAt: Date, stale: Bool)
}

enum Store {
  private struct Cached: Codable {
    var payload: Payload
    var updatedAt: Date
  }

  private static var defaults: UserDefaults? { UserDefaults(suiteName: appGroup) }

  static var token: String? { defaults?.string(forKey: tokenKey) }
  static var apiURL: String? { defaults?.string(forKey: apiURLKey) }

  static func cached() -> (Payload, Date)? {
    guard let data = defaults?.data(forKey: cacheKey),
          let c = try? JSONDecoder().decode(Cached.self, from: data) else { return nil }
    return (c.payload, c.updatedAt)
  }

  static func save(_ payload: Payload) {
    if let data = try? JSONEncoder().encode(Cached(payload: payload, updatedAt: Date())) {
      defaults?.set(data, forKey: cacheKey)
    }
  }

  /// The token was revoked (signed out from another place): forget it so the widget asks to sign in.
  static func signOut() {
    defaults?.removeObject(forKey: tokenKey)
    defaults?.removeObject(forKey: cacheKey)
  }
}

enum API {
  enum Failure: Error { case signedOut, server }

  static func request<T: Decodable>(_ path: String, method: String = "GET") async throws -> T {
    guard let token = Store.token, let base = Store.apiURL, let url = URL(string: base + "/api" + path) else {
      throw Failure.signedOut
    }
    var req = URLRequest(url: url, timeoutInterval: 10)
    req.httpMethod = method
    req.setValue("Device \(token)", forHTTPHeaderField: "Authorization")
    let (data, response) = try await URLSession.shared.data(for: req)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    if status == 401 { throw Failure.signedOut }
    guard (200..<300).contains(status) else { throw Failure.server }
    return try JSONDecoder().decode(T.self, from: data)
  }

  /// Fresh payload, or the last good one marked stale when the network fails.
  static func load() async -> WidgetState {
    do {
      let payload: Payload = try await request("/widget")
      Store.save(payload)
      return .ok(payload, updatedAt: Date(), stale: false)
    } catch Failure.signedOut {
      Store.signOut()
      return .signedOut
    } catch {
      if let (payload, at) = Store.cached() { return .ok(payload, updatedAt: at, stale: true) }
      return .offline
    }
  }
}

extension Payload {
  static let sample = Payload(
    generated_at: "",
    important: [
      Important(id: "1", sender: "Amazon Recruiting", summary: "Interview slots for round 2", reason: "Needs reply", link: "nexusmail://"),
      Important(id: "2", sender: "Prof. Rao", summary: "Lab report due Friday", reason: "Due Fri", link: "nexusmail://"),
      Important(id: "3", sender: "Team standup", summary: "Moved to 10:30 tomorrow", reason: "Meeting Tue", link: "nexusmail://"),
    ],
    categories: [
      Category(key: "important", label: "Important", unread: 4),
      Category(key: "requires_response", label: "Requires Response", unread: 2),
      Category(key: "newsletter", label: "Newsletter", unread: 11),
    ],
    tasks: [
      TaskItem(id: "a_0", task: "Submit AWS lab report", deadline: nil, deadline_text: "Nov 3", priority: "high", link: "nexusmail://"),
      TaskItem(id: "b_0", task: "Pick an interview slot", deadline: nil, deadline_text: "tomorrow", priority: "medium", link: "nexusmail://"),
    ]
  )
}
