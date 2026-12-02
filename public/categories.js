export const categories = {
  power: { type: "live", label: "লোডশেডিং", icon: "bolt", color: "amber" },
  flood: { type: "live", label: "জলাবদ্ধতা", icon: "water", color: "blue" },
  network: { type: "live", label: "নেটওয়ার্ক ডাউন", icon: "wifi", color: "violet" },
  toilet: { type: "node", label: "পাবলিক টয়লেট", icon: "toilet", color: "teal" },
  ev: { type: "node", label: "ইভি চার্জিং", icon: "plug", color: "green" },
  pharmacy: { type: "node", label: "২৪/৭ ফার্মেসি", icon: "medical", color: "green" },
  atm: { type: "node", label: "এটিএম", icon: "card", color: "teal" },
  road: { type: "node", label: "ভাঙা রাস্তা বা সেতু", icon: "road", color: "rose" }
};

export const durations = [2, 6, 24, 72, 168];
export const radii = [0, 150, 300, 500];
