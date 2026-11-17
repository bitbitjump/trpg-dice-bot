import { writeFile } from "node:fs/promises";

const API = "https://api.open5e.com/v2";
const resources = ["spells", "classes", "species", "backgrounds", "feats"];
const documents = [
  { key: "srd-2014", edition: "2014", minimum: { spells: 300, classes: 24, species: 13, backgrounds: 1, feats: 1 } },
  { key: "srd-2024", edition: "2024", minimum: { spells: 300, classes: 24, species: 9, backgrounds: 4, feats: 17 } },
];

for (const document of documents) {
  const output = {
    attribution: {
      title: document.edition === "2014" ? "D&D System Reference Document v5.1" : "D&D System Reference Document v5.2.1",
      author: "Wizards of the Coast LLC",
      source: "https://www.dndbeyond.com/srd",
      license: "CC BY 4.0",
      license_url: "https://creativecommons.org/licenses/by/4.0/",
      structured_source: "https://api.open5e.com/",
      structured_document: document.key,
    },
    generated_at: new Date().toISOString(),
  };
  for (const resource of resources) {
    const url = new URL(`${API}/${resource}/`);
    url.searchParams.set("document__key__in", document.key);
    url.searchParams.set("limit", "500");
    const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "dice-tower-srd-import" } });
    if (!response.ok) throw new Error(`${document.key}/${resource}: Open5e API ${response.status}`);
    const page = await response.json();
    if (page.next) throw new Error(`${document.key}/${resource}: 500 筆仍不足，更新腳本必須處理分頁後才能寫入。`);
    if (!Array.isArray(page.results) || page.results.length < document.minimum[resource]) {
      throw new Error(`${document.key}/${resource}: 預期至少 ${document.minimum[resource]} 筆，實際 ${page.results?.length ?? "無資料"}。`);
    }
    output[resource] = page.results;
  }
  await writeFile(new URL(`../data/dnd_srd_${document.edition}.json`, import.meta.url), `${JSON.stringify(output, null, 2)}\n`, "utf8");
  console.log(`${document.key} ` + resources.map((resource) => `${resource}=${output[resource].length}`).join(" "));
}
