import { FlexWidget, TextWidget } from 'react-native-android-widget';
import type { Page, WidgetState } from './data';

type Theme = { bg: `#${string}`; text: `#${string}`; muted: `#${string}`; line: `#${string}`; accent: `#${string}`; tag: `#${string}` };
const LIGHT: Theme = { bg: '#FFFFFF', text: '#1F1F1F', muted: '#6B6B6B', line: '#ECECEC', accent: '#1A73E8', tag: '#E8F0FE' };
const DARK: Theme = { bg: '#1E1F22', text: '#ECECEC', muted: '#A0A0A0', line: '#2E2F33', accent: '#8AB4F8', tag: '#283A55' };

const TITLES: Record<Page, string> = { important: 'Important', categories: 'Categories', tasks: 'Tasks' };
const PRIORITY: Record<string, `#${string}`> = { high: '#D93025', medium: '#F29900', low: '#80868B' };

export type WidgetProps = { state: WidgetState; page: Page; tabs: boolean; height: number };

/** Rows that fit: one on a small widget, 3–4 on medium, 6 on large. */
const rowsFor = (height: number) => Math.min(6, Math.max(1, Math.floor((height - 44) / 40)));

function time(ms: number) {
  const d = new Date(ms);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function Header({ page, tabs, state, t }: Omit<WidgetProps, 'height'> & { t: Theme }) {
  const stale = state.kind === 'ok' && state.stale ? `Updated ${time(state.updatedAt)}` : '';
  return (
    <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', width: 'match_parent', marginBottom: 6 }}>
      {tabs ? (
        (Object.keys(TITLES) as Page[]).map((p) => (
          <TextWidget
            key={p}
            text={TITLES[p]}
            clickAction="TAB"
            clickActionData={{ page: p }}
            style={{
              fontSize: 13,
              fontWeight: p === page ? '700' : '400',
              color: p === page ? t.accent : t.muted,
              marginRight: 12,
              paddingVertical: 4,
            }}
          />
        ))
      ) : (
        <TextWidget text={TITLES[page]} clickAction="REFRESH" style={{ fontSize: 14, fontWeight: '700', color: t.text }} />
      )}
      <FlexWidget style={{ flex: 1 }} />
      <TextWidget text={stale} clickAction="REFRESH" style={{ fontSize: 11, color: t.muted }} />
    </FlexWidget>
  );
}

function Message({ text, t, open }: { text: string; t: Theme; open?: boolean }) {
  return (
    <FlexWidget
      clickAction={open ? 'OPEN_APP' : 'REFRESH'}
      style={{ flex: 1, width: 'match_parent', justifyContent: 'center', alignItems: 'center' }}
    >
      <TextWidget text={text} style={{ fontSize: 13, color: t.muted, textAlign: 'center' }} />
    </FlexWidget>
  );
}

function Row({ children, link, t }: { children: any; link: string; t: Theme }) {
  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: link }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        width: 'match_parent',
        height: 40,
        borderTopWidth: 1,
        borderTopColor: t.line,
      }}
    >
      {children}
    </FlexWidget>
  );
}

function Body({ state, page, height, t }: WidgetProps & { t: Theme }) {
  if (state.kind === 'signed_out') return <Message t={t} open text="Open Nexus Mail to sign in" />;
  if (state.kind === 'offline') return <Message t={t} text="Can't reach Nexus Mail. Tap to retry." />;
  const n = rowsFor(height);
  const { important, categories, tasks } = state.payload;

  if (page === 'important') {
    if (!important.length) return <Message t={t} text="Nothing important right now" />;
    return important.slice(0, n).map((e) => (
      <Row key={e.id} link={e.link} t={t}>
        <FlexWidget style={{ flex: 1, flexDirection: 'column' }}>
          <TextWidget
            text={e.sender ?? 'Email'}
            maxLines={1}
            truncate="END"
            style={{ fontSize: 13, fontWeight: '600', color: t.text }}
          />
          <TextWidget text={e.summary} maxLines={1} truncate="END" style={{ fontSize: 12, color: t.muted }} />
        </FlexWidget>
        <TextWidget
          text={e.reason}
          style={{ fontSize: 11, color: t.accent, backgroundColor: t.tag, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, marginLeft: 6 }}
        />
      </Row>
    ));
  }

  if (page === 'categories') {
    if (!categories.length) return <Message t={t} text="No unread email" />;
    return categories.slice(0, n).map((c) => (
      <Row key={c.key} link={`nexusmail://category/${encodeURIComponent(c.key)}`} t={t}>
        <FlexWidget style={{ flex: 1 }}>
          <TextWidget text={c.label} maxLines={1} truncate="END" style={{ fontSize: 13, color: t.text }} />
        </FlexWidget>
        <TextWidget text={String(c.unread)} style={{ fontSize: 13, fontWeight: '700', color: t.accent }} />
      </Row>
    ));
  }

  if (!tasks.length) return <Message t={t} text="No open tasks" />;
  return tasks.slice(0, n).map((task) => (
    <Row key={task.id} link={task.link} t={t}>
      <FlexWidget
        clickAction="DONE"
        clickActionData={{ id: task.id }}
        accessibilityLabel={`Mark ${task.task} done`}
        style={{ width: 32, height: 40, justifyContent: 'center' }}
      >
        <FlexWidget style={{ width: 18, height: 18, borderRadius: 4, borderWidth: 2, borderColor: PRIORITY[task.priority] ?? t.muted }} />
      </FlexWidget>
      <FlexWidget style={{ flex: 1 }}>
        <TextWidget text={task.task} maxLines={1} truncate="END" style={{ fontSize: 13, color: t.text }} />
      </FlexWidget>
      <TextWidget text={task.deadline_text ?? ''} maxLines={1} style={{ fontSize: 11, color: t.muted, marginLeft: 6 }} />
    </Row>
  ));
}

function Widget(props: WidgetProps & { t: Theme }) {
  return (
    <FlexWidget
      style={{
        height: 'match_parent',
        width: 'match_parent',
        flexDirection: 'column',
        backgroundColor: props.t.bg,
        borderRadius: 16,
        padding: 12,
      }}
    >
      <Header {...props} />
      <FlexWidget style={{ flex: 1, width: 'match_parent', flexDirection: 'column' }}>
        <Body {...props} />
      </FlexWidget>
    </FlexWidget>
  );
}

export function NexusWidget(props: WidgetProps) {
  return { light: <Widget {...props} t={LIGHT} />, dark: <Widget {...props} t={DARK} /> };
}
