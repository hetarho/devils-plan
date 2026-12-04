// The side panel's slot for what a player consults rather than acts on: standings, records and rules.
// A view parks those nodes in its own box here and removes the box when it leaves. On a narrow screen the slot opens as a sheet.
export function createInfo(home) {
  const box = document.createElement("div");
  box.className = "match-info";
  (document.getElementById("table-info") ?? home).append(box);
  return box;
}
