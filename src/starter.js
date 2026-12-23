// Roadmaps that need no AI. Each track is an ordered list of topics with practice.
// Problem lines are LeetCode titles; their links are built from the title.
import { daysBetween, studyDates } from "./dates.js";
import { placeDays, placeMilestones, placePhases } from "./plan.js";
import { InputError } from "./clean.js";

const lc = (title) => ({ title, url: `https://leetcode.com/problems/${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}/` });

const CODING = [
  ["Foundations", "Arrays", "Most problems start with one simple loop. Write that first.", ["Running Sum of 1d Array", "Remove Duplicates from Sorted Array", "Move Zeroes", "Rotate Array"]],
  ["Foundations", "Hashing", "\"Have I seen this before?\" usually means a hash map.", ["Two Sum", "Contains Duplicate", "Valid Anagram", "Group Anagrams"]],
  ["Foundations", "Two pointers", "Sorted input often means one pointer from each end.", ["Valid Palindrome", "Two Sum II - Input Array Is Sorted", "Container With Most Water", "3Sum"]],
  ["Core patterns", "Sliding window", "Grow the right side. Shrink the left when the rule breaks.", ["Best Time to Buy and Sell Stock", "Longest Substring Without Repeating Characters", "Minimum Size Subarray Sum", "Permutation in String"]],
  ["Core patterns", "Binary search", "You need a safe reason to throw away one half.", ["Binary Search", "Search Insert Position", "Search in Rotated Sorted Array", "Koko Eating Bananas"]],
  ["Core patterns", "Stack", "Last opened, first closed means a stack.", ["Valid Parentheses", "Min Stack", "Daily Temperatures", "Evaluate Reverse Polish Notation"]],
  ["Core patterns", "Linked list", "Save the next node before you change the link.", ["Reverse Linked List", "Merge Two Sorted Lists", "Linked List Cycle", "Remove Nth Node From End of List"]],
  ["Trees and graphs", "Trees", "Ask the left, ask the right, combine the answers.", ["Maximum Depth of Binary Tree", "Same Tree", "Binary Tree Level Order Traversal", "Validate Binary Search Tree"]],
  ["Trees and graphs", "Heap", "For the k largest, keep a min heap of size k.", ["Kth Largest Element in an Array", "Top K Frequent Elements", "K Closest Points to Origin", "Task Scheduler"]],
  ["Trees and graphs", "Graphs", "Create the visited set first, or you will loop forever.", ["Number of Islands", "Rotting Oranges", "Course Schedule", "Pacific Atlantic Water Flow"]],
  ["Hard parts", "Backtracking", "Every element has two choices: take it or leave it.", ["Subsets", "Permutations", "Combination Sum", "Word Search"]],
  ["Hard parts", "Dynamic programming", "Write the recursion first, then remember its answers.", ["Climbing Stairs", "House Robber", "Coin Change", "Longest Common Subsequence"]],
  ["Hard parts", "Greedy and intervals", "When you see intervals, sort by start first.", ["Jump Game", "Merge Intervals", "Insert Interval", "Non-overlapping Intervals"]],
].map(([phase, topic, key, titles]) => ({ phase, topic, key, practice: titles.map(lc) }));

const p = (title) => ({ title });
const WEB = [
  ["The page", "HTML", "Pick the tag that says what the thing is.", ["Build a one-page profile using only HTML", "Build a sign-up form with labels and checks"]],
  ["The page", "CSS layout", "Decide the layout on a phone first, then widen it.", ["Rebuild a simple landing page with flexbox", "Make a photo grid that works on phone and desktop"]],
  ["The page", "JavaScript basics", "Read the error message from the top. It names the line.", ["Write 10 small functions: sum, max, reverse, count", "Build a tip calculator"]],
  ["Interaction", "The DOM and events", "State first, then draw the page from the state.", ["Build a to-do list that survives a refresh", "Build a quiz with a score"]],
  ["Interaction", "Fetching data", "Every request can be loading, failed or done. Show all three.", ["Show data from a free public API", "Add search and an error message to it"]],
  ["Interaction", "Git and publishing", "Commit small steps with a message that says why.", ["Put a project on GitHub with a clear README", "Publish it so a friend can open it"]],
  ["Real apps", "React", "If two components need the same state, move it to their parent.", ["Rebuild your to-do list in React", "Split it into components with clear props"]],
  ["Real apps", "Node and APIs", "Never trust input from the browser. Check it on the server.", ["Write an API with four routes", "Check input and return the right status codes"]],
  ["Real apps", "Databases", "An index makes reads faster and writes slower.", ["Design tables for a small shop", "Connect your API to a database"]],
  ["Proof", "Login and security", "Store password hashes, never passwords.", ["Add sign-up and login to your app", "Write down how each route decides who may use it"]],
  ["Proof", "Portfolio project", "One finished project beats five started ones.", ["Build one app that solves your own problem", "Record a two-minute demo and write its README"]],
].map(([phase, topic, key, practice]) => ({ phase, topic, key, practice: practice.map(p) }));

const ownTopics = (names) => names.map((topic, i) => ({
  phase: i < names.length / 3 ? "Learn the base" : i < (names.length * 2) / 3 ? "Go deeper" : "Finish strong",
  topic,
  key: "Close the book and explain it out loud. The gaps you hear are what to study next.",
  practice: [p(`${topic}: solve or write 5 exercises without notes`), p(`${topic}: explain it on one page from memory`), p(`${topic}: do one harder exercise with a timer`)],
}));

const splitTopics = (s) => [...new Set(s.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean))].slice(0, 40);

export function starterPlan(profile) {
  const { start, deadline, daysOff, hours, kind } = profile;
  const track = kind === "coding" ? CODING : kind === "web" ? WEB : ownTopics(splitTopics(profile.topics));
  if (!track.length) throw new InputError("List your topics, separated by commas, so the roadmap has something to plan.");

  // A topic is skipped only when the person named it as known, and never all of them.
  const known = splitTopics(profile.known).map((t) => t.toLowerCase());
  const left = track.filter((t) => !known.includes(t.topic.toLowerCase()));
  const topics = left.length ? left : track;

  const dates = studyDates(start, 180, daysOff, deadline);
  if (!dates.length) throw new InputError("There are no study days before your deadline. Change the deadline or your days off.");
  const minutes = Math.max(20, Math.round((hours * 60) / 3 / 5) * 5);
  const seen = new Map();

  const days = dates.map((date, i) => {
    if (i % 7 === 6 || (i === dates.length - 1 && i > 2)) {
      return { focus: "Review and test", key: "What you can do without notes is what you know.", tasks: [
        { kind: "test", title: "Give yourself a timed test on this week's topics", min: minutes * 2, topic: "Review" },
        { kind: "review", title: "Redo the hardest thing from this week without help", min: minutes, topic: "Review" },
      ] };
    }
    const t = topics[Math.min(topics.length - 1, Math.floor((i / dates.length) * topics.length))];
    const n = seen.get(t.topic) || 0;
    seen.set(t.topic, n + 1);
    const each = hours >= 2 ? 2 : 1;
    const from = n * each;
    const fresh = t.practice.slice(from, from + each);
    const practice = fresh.length ? fresh : [p(`${t.topic}: redo ${t.practice[from % t.practice.length].title.replace(`${t.topic}: `, "")} from a blank page`)];
    return { focus: t.topic, key: t.key, tasks: [
      { kind: "learn", title: n ? `${t.topic}: study the part you found hardest` : `${t.topic}: learn the basics`, find: `${t.topic} ${kind === "coding" ? "algorithm" : ""} explained for beginners`, min: minutes, topic: t.topic },
      ...practice.map((x) => ({ kind: kind === "web" ? "build" : "practice", ...x, min: minutes, topic: t.topic })),
    ] };
  });

  const phases = [];
  for (const t of topics) {
    const last = phases.at(-1);
    if (last?.title === t.phase) { last.topics.push(t.topic); last.weeks += 1; }
    else phases.push({ title: t.phase, topics: [t.topic], weeks: 1 });
  }
  const weeks = Math.max(1, Math.ceil(daysBetween(start, deadline) / 7));
  return {
    title: profile.goal,
    summary: `${dates.length} study days, ${topics.length} topics, and a test every seventh study day.`,
    phases: placePhases(phases, start, deadline),
    milestones: placeMilestones([
      { week: 1, title: "First full week done", why: "The habit matters more than the topic this week." },
      ...(weeks > 3 ? [{ week: Math.ceil(weeks / 2), title: "Halfway test", why: "Take one full timed test and compare it with week one." }] : []),
      { week: weeks, title: profile.goal, why: "The day you planned for." },
    ], start, deadline),
    days: placeDays(days, dates),
    by: "starter",
  };
}
