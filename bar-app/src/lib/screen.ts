// Sends frames to the Bar, only what changed, one request at a time.
import { device } from "@shared/device";

/** One element as POST /api/display/draw takes it. */
export type Element = Record<string, unknown> & { id: string };

export interface Screen {
  /** Shows exactly these elements. Never throws; a request made while one is running is folded into the next. */
  draw(elements: Element[]): Promise<void>;
  /** Clears the screens and forgets what was sent, so the next draw starts from nothing. */
  reset(): void;
}

export function createScreen(app: string, report: (err: unknown) => void): Screen {
  let shown = new Map<string, string>();
  let running = false;
  let pending: Element[] | null = null;
  let clearFirst = false;
  /** Bumped by reset(): a frame that was already being sent then must not record what it showed. */
  let generation = 0;

  const send = (elements: Element[]) => device.DisplayDraw({ application_name: app, priority: 50, elements });

  async function once(elements: Element[]): Promise<void> {
    const started = generation;
    // Each element is serialised once per frame; the same strings become what was shown.
    const next = new Map<string, string>();
    const changed: Element[] = [];
    for (const e of elements) {
      const json = JSON.stringify(e);
      next.set(e.id, json);
      if (shown.get(e.id) !== json) changed.push(e);
    }
    const gone: string[] = [];
    shown.forEach((_v, id) => {
      if (!next.has(id)) gone.push(id);
    });
    try {
      if (clearFirst) {
        clearFirst = false;
        await device.DisplayClear({ application_name: app });
      }
      if (gone.length > 0) await device.DisplayClear({ application_name: app, element_ids: gone });
      if (changed.length > 0) await send(changed);
    } catch (err) {
      // A delete of an id that is already gone fails as a whole, and an id can't change type: start from nothing.
      report(err);
      shown.clear();
      await device.DisplayClear({ application_name: app });
      if (elements.length > 0) await send(elements);
    }
    // After a reset the screen was cleared (or will be): keep shown empty so the next frame sends everything.
    if (started === generation) shown = next;
  }

  return {
    async draw(elements: Element[]): Promise<void> {
      pending = elements;
      if (running) return;
      running = true;
      while (pending) {
        const now = pending;
        pending = null;
        await once(now).catch(report);
      }
      running = false;
    },
    reset(): void {
      generation++;
      shown.clear();
      clearFirst = true;
    },
  };
}
