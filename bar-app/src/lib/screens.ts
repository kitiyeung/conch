// Which screens are private, from the "Who can see the screens" setting. Private text (a pad's own label, answers,
// the run's errors) only ever draws on a screen marked private here; the views and the fetching rules read the result.

export interface Privacy {
  /** The front (72x16) may show a pad's own label. Answers and errors never draw there: it is too small for them. */
  frontPrivate: boolean;
  /** The back (160x80) may show pads' own labels, answers and errors, and answers are fetched for it. */
  backPrivate: boolean;
}

/** The setting's values (settings.json, version 2), each mapped to which screens are private. Version 1 offered
 * back_private and both_public only: both keep their names and meaning, so a value saved under version 1 still reads. */
const SCREENS: Record<string, Privacy> = {
  back_private: { frontPrivate: false, backPrivate: true },
  front_private: { frontPrivate: true, backPrivate: false },
  both_private: { frontPrivate: true, backPrivate: true },
  both_public: { frontPrivate: false, backPrivate: false },
};

const DEFAULT = "back_private";

/** The privacy for a saved setting value. Anything unknown (or no settings at all) is the default: front public, back private. */
export function privacyOf(value: unknown): Privacy {
  const known = typeof value === "string" && Object.prototype.hasOwnProperty.call(SCREENS, value) ? SCREENS[value]! : SCREENS[DEFAULT]!;
  return { ...known };
}
