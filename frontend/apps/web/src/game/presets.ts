export interface TimePreset {
  group: "Bullet" | "Blitz" | "Rapid";
  initialSeconds: number;
  incrementSeconds: number;
  label: string;
}

const preset = (group: TimePreset["group"], minutes: number, inc: number): TimePreset => ({
  group,
  initialSeconds: minutes * 60,
  incrementSeconds: inc,
  label: `${minutes}+${inc}`,
});

export const PRESETS: TimePreset[] = [
  preset("Bullet", 1, 0),
  preset("Bullet", 2, 1),
  preset("Blitz", 3, 0),
  preset("Blitz", 3, 2),
  preset("Blitz", 5, 0),
  preset("Blitz", 5, 3),
  preset("Rapid", 10, 0),
  preset("Rapid", 10, 5),
  preset("Rapid", 15, 10),
];

/** Unlimited time; always casual (never rated). */
export const UNLIMITED = {
  initialSeconds: 0,
  incrementSeconds: 0,
  label: "Không giới hạn",
} as const;
