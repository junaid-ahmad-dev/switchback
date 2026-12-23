// The web development track. phase | topic | second block | the one thing to remember | exercise ; exercise
export const PHASES = [
  ["The page", "HTML, layout and the first JavaScript"],
  ["Interaction", "Events, data from the internet, publishing"],
  ["Real apps", "React, servers and databases"],
  ["Proof", "Login, tests and one finished project"],
];

export const DAYS = `
0 | HTML | cs: Networks: everything that happens between typing a URL and seeing the page | Pick the tag that says what the thing is. | Build a one-page profile using only HTML ; Rebuild a recipe page with headings, lists and a table
0 | HTML forms | cs: What the browser sends when you submit a form. Watch it in the network tab | Every field needs a label. | Build a sign-up form with labels and checks ; Make the form usable with only the keyboard
0 | CSS basics | dev: Copy the colours, sizes and spacing of a page you like into a list | Change one thing at a time in the browser's inspector. | Style your profile page with your own colours and spacing ; Recreate one card from a site you like
0 | CSS layout | dev: Put your work on Git: init, add, commit, with messages that say why | Decide the layout on a phone first, then widen it. | Rebuild a simple landing page with flexbox ; Make a photo grid that works on phone and desktop
0 | JavaScript basics | cs: What a variable, a function and a loop really do in memory | Read the error message from the top. It names the line. | Write 5 small functions: sum, max, reverse, count, unique ; Build a tip calculator
0 | JavaScript arrays and objects | cs: Time complexity: O(1), O(n), O(n²). Work it out for your last two functions | map makes a new list, filter chooses, reduce combines. | Filter and sort a list of products by price ; Count how often each word appears in a text
1 | The DOM and events | dev: Read one of your own scripts aloud and explain every line | State first, then draw the page from the state. | Build a to-do list with add, tick and delete ; Build a quiz with a score
1 | Saving data in the browser | dev: Find three places where your page breaks with empty input | Anything saved in the browser can be read and changed by the user. | Make your to-do list survive a refresh ; Add a dark mode that remembers the choice
1 | Async JavaScript | cs: The event loop: what runs now, what waits, and in which order | Every request can be loading, failed or done. Show all three. | Show data from a free public API ; Add search, and a clear message when it fails
1 | Publishing | dev: Write a README that lets a stranger run your project | A project nobody can open does not count as proof. | Put a project on GitHub with a clear README ; Publish it so a friend can open it on a phone
2 | React basics | cs: Why keys matter in a list, shown with a broken example | A component is a function from data to screen. | Rebuild your to-do list in React ; Split it into components with clear props
2 | React state | dev: Draw which component owns each piece of state in your app | If two components need the same state, move it to their parent. | Build a cart with quantities and a total ; Add a filter that keeps the cart unchanged
2 | React effects and data | cs: Caching: how old may each piece of data be? | An effect is for things outside React. Most code does not need one. | Load products from an API with loading and error states ; Cancel an old search when a new one starts
2 | Node and HTTP | cs: Status codes: 200, 201, 400, 401, 403, 404, 409, 500. One example of each | Never trust input from the browser. Check it on the server. | Write an API with four routes for notes ; Check input and return the right status codes
2 | Databases | cs: SQL: select, where, join, group by. Write 5 queries yourself | An index makes reads faster and writes slower. | Design tables for a small shop ; Connect your notes API to a database
2 | Connecting both sides | design: Draw your app: browser, server, database, and what each one checks | Agree on the shape of the data before you write either side. | Show your own API's data in React ; Handle two people editing the same note
3 | Login and security | design: How sessions and tokens differ, and how each one ends | Store password hashes, never passwords. | Add sign-up and login to your app ; Write down how each route decides who may use it
3 | Testing | dev: Write the five cases most likely to break your app | Test what would hurt if it broke. | Write 5 tests for your API ; Write one test that sends the same request twice
3 | Speed and access for everyone | design: Measure your page, change one thing, measure again | Measure first. Guesses about speed are usually wrong. | Run a Lighthouse check and fix the top two problems ; Use your site with a keyboard and a screen reader
3 | Portfolio project: plan | design: Write what you will leave out, and why | One finished project beats five started ones. | Write the problem, the user and the five screens ; Build the smallest version that works end to end
3 | Portfolio project: build | dev: Ask someone to use it while you stay silent. Note where they stop | Ship something small every day. | Finish the main flow, with errors handled ; Add the one feature that makes it yours
3 | Portfolio project: show | story: Explain the project in 2 minutes: problem, choice, work, result | Say what you built, what you chose, and what you would change. | Write its README with screenshots ; Record a two-minute demo
`.trim().split("\n").map((line) => {
  const [phase, topic, second, key, exercises] = line.split(" | ");
  const colon = second.indexOf(":");
  return { phase: Number(phase), topic, key, lectures: [], problems: exercises.split(" ; "), second: { kind: second.slice(0, colon), title: second.slice(colon + 2) } };
});
