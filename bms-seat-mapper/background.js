chrome.action.onClicked.addListener((tab) => {
  if (tab.id) chrome.tabs.sendMessage(tab.id, { type: "BMS_TOGGLE" }).catch(() => {});
});
