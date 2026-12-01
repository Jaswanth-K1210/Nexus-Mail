import { requestWidgetUpdate, type WidgetTaskHandlerProps } from 'react-native-android-widget';
import { cachedWidget, completeTask, getTab, loadWidget, setTab, type Page, type WidgetState } from './data';
import { NexusWidget } from './NexusWidget';

// Must match the widget names in app.config.ts.
const SINGLE: Record<string, Page> = { Important: 'important', Categories: 'categories', Tasks: 'tasks' };
export const WIDGET_NAMES = [...Object.keys(SINGLE), 'Nexus'];

async function render(name: string, state: WidgetState, height: number) {
  const tabs = !(name in SINGLE);
  const page = SINGLE[name] ?? (await getTab());
  return NexusWidget({ state, page, tabs, height });
}

export async function widgetTaskHandler({ widgetInfo, widgetAction, clickAction, clickActionData, renderWidget }: WidgetTaskHandlerProps) {
  const { widgetName, height } = widgetInfo;
  switch (widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
      renderWidget(await render(widgetName, await loadWidget(), height));
      return;
    case 'WIDGET_RESIZED':
      renderWidget(await render(widgetName, await cachedWidget(), height));
      return;
    case 'WIDGET_CLICK':
      if (clickAction === 'TAB') {
        await setTab(clickActionData?.page as Page);
        renderWidget(await render(widgetName, await cachedWidget(), height));
      } else if (clickAction === 'DONE') {
        const state = await completeTask(String(clickActionData?.id));
        renderWidget(await render(widgetName, state, height));
        await redrawAll(state, widgetName);
      } else if (clickAction === 'REFRESH') {
        await refreshAllWidgets();
      }
      return;
  }
}

async function redrawAll(state: WidgetState, except?: string) {
  await Promise.all(
    WIDGET_NAMES.filter((n) => n !== except).map((widgetName) =>
      requestWidgetUpdate({ widgetName, renderWidget: (info) => render(widgetName, state, info.height) }),
    ),
  );
}

/** Fetch once and redraw every widget on the home screen. Used by push, sign-in and app foreground. */
export async function refreshAllWidgets() {
  await redrawAll(await loadWidget());
}
