const TRAVELLER_GROUP = "traveller";
const TRAVELLER_GROUP_ORDER = 1000;

/**
 * Move this module's tool off In  dedicated Traveller control segment
 * Shipyard and Map use the same group and may create it first.
 * @param {object[] | Record<string, object>} controls
 * @param {object} tool
 */
export function placeBankSceneControl(controls, tool) {
  if (!controls || typeof controls !== "object" || !tool?.name) return;
  const notes = sceneControl(controls, "notes");
  if (notes) removeSceneTool(notes, tool.name);

  let group = sceneControl(controls, TRAVELLER_GROUP);
  if (!group) {
    group = {
      name: TRAVELLER_GROUP,
      title: "Traveller",
      icon: "fa-solid fa-shuttle-space",
      order: TRAVELLER_GROUP_ORDER,
      visible: true,
      tools: Array.isArray(controls) ? [] : {}
    };
    if (Array.isArray(controls)) controls.push(group);
    else controls[TRAVELLER_GROUP] = group;
  }

  if (!sceneToolPresent(group, tool.name)) addSceneTool(group, tool, Array.isArray(controls));
  group.order = TRAVELLER_GROUP_ORDER;
  if (!Array.isArray(controls)) return;
  const index = controls.indexOf(group);
  if (index >= 0 && index < controls.length - 1) {
    controls.splice(index, 1);
    controls.push(group);
  }
}

/**
 * @param {object[] | Record<string, object>} controls
 * @param {string} name
 * @returns {object | undefined}
 */
function sceneControl(controls, name) {
  if (Array.isArray(controls)) return controls.find((entry) => entry?.name === name);
  if (!Object.prototype.hasOwnProperty.call(controls, name)) return undefined;
  const group = controls[name];
  return group && typeof group === "object" ? group : undefined;
}

/**
 * @param {object} group
 * @param {string} name
 */
function removeSceneTool(group, name) {
  const tools = group.tools;
  if (Array.isArray(tools)) {
    for (let index = tools.length - 1; index >= 0; index -= 1) {
      if (tools[index]?.name === name) tools.splice(index, 1);
    }
    return;
  }
  if (!tools || typeof tools !== "object") return;
  for (const [key, entry] of Object.entries(tools)) {
    if (key === name || entry?.name === name) delete tools[key];
  }
}

/**
 * @param {object} group
 * @param {string} name
 * @returns {boolean}
 */
function sceneToolPresent(group, name) {
  const tools = group.tools;
  if (Array.isArray(tools)) return tools.some((entry) => entry?.name === name);
  if (!tools || typeof tools !== "object") return false;
  if (Object.prototype.hasOwnProperty.call(tools, name)) return true;
  return Object.values(tools).some((entry) => entry?.name === name);
}

/**
 * @param {object} group
 * @param {object} tool
 * @param {boolean} arrayControls
 */
function addSceneTool(group, tool, arrayControls) {
  if (!Array.isArray(group.tools) && (!group.tools || typeof group.tools !== "object")) {
    group.tools = arrayControls ? [] : {};
  }
  if (Array.isArray(group.tools)) {
    group.tools.push(tool);
    return;
  }
  group.tools[tool.name] = tool;
}
