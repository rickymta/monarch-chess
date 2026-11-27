/** Dark tooltip styling shared by the recharts charts (the default is white with cream text). */
export const chartTooltipProps = {
  contentStyle: {
    background: "var(--mk-surface)",
    border: "1px solid var(--mk-border)",
    borderRadius: 8,
  },
  labelStyle: { color: "var(--mk-text)" },
} as const;

/** Hover highlight for bar charts. */
export const barCursor = { fill: "#ffffff10" } as const;
