import AppIntents
import WidgetKit

/// Runs in the widget extension when a task's checkbox is tapped, without opening the app.
struct CompleteTaskIntent: AppIntent {
  static var title: LocalizedStringResource = "Complete task"
  static var isDiscoverable = false

  @Parameter(title: "Task ID") var taskID: String

  init() {}
  init(taskID: String) { self.taskID = taskID }

  private struct Tasks: Decodable { let tasks: [TaskItem] }

  func perform() async throws -> some IntentResult {
    let id = taskID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? taskID
    if let result: Tasks = try? await API.request("/widget/tasks/\(id)/done", method: "POST"),
       var (payload, _) = Store.cached() {
      payload.tasks = result.tasks
      Store.save(payload)
    }
    WidgetCenter.shared.reloadAllTimelines()
    return .result()
  }
}
