import SwiftUI
import WidgetKit

struct NexusEntry: TimelineEntry {
  let date: Date
  let state: WidgetState
}

struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> NexusEntry {
    NexusEntry(date: Date(), state: .ok(.sample, updatedAt: Date(), stale: false))
  }

  func getSnapshot(in context: Context, completion: @escaping (NexusEntry) -> Void) {
    if context.isPreview { return completion(placeholder(in: context)) }
    Task { completion(NexusEntry(date: Date(), state: await API.load())) }
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<NexusEntry>) -> Void) {
    Task {
      let entry = NexusEntry(date: Date(), state: await API.load())
      completion(Timeline(entries: [entry], policy: .after(Date().addingTimeInterval(15 * 60))))
    }
  }
}

enum Page: String {
  case important = "Important", categories = "Categories", tasks = "Tasks"
}

private let appURL = URL(string: "nexusmail://")!
private func url(_ s: String) -> URL { URL(string: s) ?? appURL }

private func priorityColor(_ p: String) -> Color {
  switch p {
  case "high": return .red
  case "low": return .gray
  default: return .orange
  }
}

struct PageView: View {
  let page: Page
  let entry: NexusEntry
  @Environment(\.widgetFamily) private var family

  private var limit: Int { family == .systemLarge ? 6 : (page == .important ? 3 : 4) }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(page.rawValue).font(.headline)
        Spacer()
        if case let .ok(_, updatedAt, true) = entry.state {
          Text("Updated \(updatedAt, style: .time)").font(.caption2).foregroundStyle(.secondary)
        }
      }
      content
      Spacer(minLength: 0)
    }
    .widgetURL(appURL)
    .containerBackground(Color("$widgetBackground"), for: .widget)
  }

  @ViewBuilder private var content: some View {
    switch entry.state {
    case .signedOut: message("Open Nexus Mail to sign in")
    case .offline: message("Can't reach Nexus Mail")
    case let .ok(payload, _, _):
      switch page {
      case .important: important(payload.important)
      case .categories: categories(payload.categories)
      case .tasks: tasks(payload.tasks)
      }
    }
  }

  private func message(_ text: String) -> some View {
    Text(text).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  @ViewBuilder private func important(_ items: [Important]) -> some View {
    if items.isEmpty { message("Nothing important right now") }
    ForEach(items.prefix(limit)) { e in
      Link(destination: url(e.link)) {
        HStack(spacing: 6) {
          VStack(alignment: .leading, spacing: 1) {
            Text(e.sender ?? "Email").font(.subheadline.weight(.semibold)).lineLimit(1).privacySensitive()
            Text(e.summary).font(.caption).foregroundStyle(.secondary).lineLimit(1).privacySensitive()
          }
          Spacer(minLength: 4)
          Text(e.reason)
            .font(.caption2.weight(.medium))
            .padding(.horizontal, 6).padding(.vertical, 2)
            .background(Capsule().fill(Color.accentColor.opacity(0.15)))
            .foregroundStyle(Color.accentColor)
        }
      }
    }
  }

  @ViewBuilder private func categories(_ items: [Category]) -> some View {
    if items.isEmpty { message("No unread email") }
    ForEach(items.prefix(limit)) { c in
      Link(destination: url("nexusmail://category/\(c.key)")) {
        HStack {
          Text(c.label).font(.subheadline).lineLimit(1)
          Spacer()
          Text("\(c.unread)").font(.subheadline.weight(.bold)).foregroundStyle(Color.accentColor)
        }
      }
    }
  }

  @ViewBuilder private func tasks(_ items: [TaskItem]) -> some View {
    if items.isEmpty { message("No open tasks") }
    ForEach(items.prefix(limit)) { t in
      HStack(spacing: 8) {
        Button(intent: CompleteTaskIntent(taskID: t.id)) {
          Image(systemName: "circle").foregroundStyle(priorityColor(t.priority))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Mark \(t.task) done")
        Link(destination: url(t.link)) {
          HStack {
            Text(t.task).font(.subheadline).lineLimit(1).privacySensitive()
            Spacer(minLength: 4)
            if let due = t.deadline_text {
              Text(due).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            }
          }
        }
      }
    }
  }
}

private func pageWidget(_ page: Page, _ description: String) -> some WidgetConfiguration {
  StaticConfiguration(kind: page.rawValue, provider: Provider()) { entry in
    PageView(page: page, entry: entry)
  }
  .configurationDisplayName(page.rawValue)
  .description(description)
  .supportedFamilies([.systemMedium, .systemLarge])
}

struct ImportantWidget: Widget {
  var body: some WidgetConfiguration { pageWidget(.important, "Your top unread emails and why they matter.") }
}

struct CategoriesWidget: Widget {
  var body: some WidgetConfiguration { pageWidget(.categories, "Unread counts per category.") }
}

struct TasksWidget: Widget {
  var body: some WidgetConfiguration { pageWidget(.tasks, "Open tasks from your email. Tap the circle to complete one.") }
}

// Add all three and drag them onto each other to make a Smart Stack you can swipe.
@main
struct NexusWidgets: WidgetBundle {
  var body: some Widget {
    ImportantWidget()
    CategoriesWidget()
    TasksWidget()
  }
}
