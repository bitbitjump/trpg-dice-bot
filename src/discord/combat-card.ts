export type CombatCard = {
  color: number;
  title: string;
  description?: string;
  fields?: { name: string; value: string }[];
};

export function combatCard(title: string, description: string, recent?: string): { content: string; embeds: CombatCard[] } {
  const card: CombatCard = { color: 0x36ae86, title };
  if (description) card.description = shorten(description, 4000);
  if (recent) card.fields = [{ name: "最近結果", value: shorten(recent, 1000) }];
  return { content: "", embeds: [card] };
}

function shorten(text: string, limit: number): string {
  return text.length > limit ? text.slice(0, limit - 1).trimEnd() + "…" : text;
}
