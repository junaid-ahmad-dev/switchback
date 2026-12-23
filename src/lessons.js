// Lessons for the "Learn from your own work" step, for people who study without an AI.
// Each one teaches an idea that nearly every real app needs, then asks about the reader's own project.
// Format: "## " starts a heading, a ``` fence holds code or a diagram, a blank line ends a paragraph.
const q = (question, answer) => ({ q: question, a: answer });

export const LESSONS = [
  { title: "Follow one click all the way down", read: `Pick any button in an app you use or build. Pressing it starts a chain, and most engineers can only describe half of it.

\`\`\`
button -> browser code -> request -> server route
       -> check who you are -> check the input
       -> database -> response -> screen updates
\`\`\`

## Why the whole chain matters
When something breaks, the error shows up in one place and starts in another. "The page is blank" can be a wrong address, an expired login, a slow query, or a screen that does not handle an empty list. Someone who knows the chain checks each link in order. Someone who does not starts changing code.

## The two links people forget
The first is checking the input on the server. The browser's check is only a convenience, because anyone can send a request without your page. The second is the way back. The request can succeed and the screen can still be wrong, because nobody told it to load the new data.

## Try it
Open the network tab in your browser, press one button, and read the request. Look at the address, the method, what was sent, the status code, and what came back.`,
    points: ["A click passes through about eight links before the screen changes", "Input is checked on the server, always", "An error often starts one or two links before the place you see it"],
    questions: [q("Choose one button in your own project. Write every link in its chain, in order.", "A good answer names the real route, the real table, and the check that decides who may do it. If you skipped a link, that is the part to read in your code today."), q("The button works on your computer and fails for one user. Which links do you check first, and why?", "Start with what differs between you and them: their login and permissions, their input, and their data. The code is the same for both, so it is the least likely cause."), q("Why is it unsafe to hide a delete button from normal users and stop there?", "Hiding a button changes the page, not the server. The request can still be sent by hand, so the route itself must check who is asking.")] },
  { title: "The same request, twice", read: `A phone on a weak network sends "pay 500". The server takes the money, and the reply gets lost. The app sees no answer, so it tries again. Did the customer pay once or twice?

## The idea
An operation is idempotent when doing it twice has the same effect as doing it once. Setting a light to "on" is idempotent. Pressing a toggle is not.

## How to get it
The app creates a random key for each action, not for each attempt, and sends it with every retry.

\`\`\`
first try:  key 7f3a  -> not seen -> charge, save key + answer
retry:      key 7f3a  -> seen     -> return the saved answer
\`\`\`

The key and the charge must be saved together. If you charge first and save the key later, a crash in between brings the bug back.

## The common mistake
Many people check "does this key exist?" and then insert it. Two copies can both check at the same moment and both find nothing. A unique rule in the database closes that gap, because only one insert can win.

## Say it in two sentences
Networks lose replies, so clients retry. A key per action lets the server recognise a retry and return the first answer instead of doing the work again.`,
    points: ["Retries are normal, so design for them", "One key per action, reused on every retry", "A unique rule in the database decides the winner"],
    questions: [q("Which action in your own project would hurt most if it ran twice?", "Look for money, messages, bookings and stock. Reading data twice is harmless, so those routes need nothing."), q("Why must the key be made by the client and not by the server?", "The server cannot tell a retry from a new request. Only the client knows both attempts belong to one action."), q("A user really wants to buy the same thing twice. How does your design allow it?", "A new purchase is a new action, so it gets a new key. The same key is reused only for retries of one press.")] },
  { title: "Two people, one last seat", read: `One seat is left. Two people press Book in the same second.

\`\`\`
A: read seats = 1
B: read seats = 1
A: write seats = 0, booked
B: write seats = 0, booked   <- sold twice
\`\`\`

Both read before either wrote. This is a race condition. It never shows up when you test alone, and it shows up on your busiest day.

## Three ways out
**One step instead of two.** Ask the database to reduce the count only if it is above zero, then look at how many rows changed. Zero rows means someone else won.

**A lock.** The first person locks the row, and the second waits, then reads the new value. It is easy to reason about, and slow if many people want the same row.

**A unique rule.** Store one row per seat and make the seat number unique. The second insert fails, and you turn that error into a kind message.

## Transactions are not enough alone
A transaction makes several writes succeed or fail together. At the usual settings it does not stop two transactions from reading the same old value. You still need one of the three ways above.`,
    points: ["Read, decide, write is unsafe when two people do it together", "Put the condition inside the write", "A transaction alone does not prevent this race"],
    questions: [q("Where does your own project read a value, decide, and then write it back?", "Typical places are stock, balances, usernames, and anything with a limit. Each one is a possible race."), q("When would you choose a lock over a conditional update?", "When the decision needs several reads or rules that do not fit in one statement. For a simple count, the conditional update is shorter and faster."), q("How would you test this, since it never fails by hand?", "Send many requests at the same time from a script, then check the final state: exactly one booking, and a count that never went below zero.")] },
  { title: "Why a cache makes things fast, and wrong", read: `A page needs data that takes three seconds to build. A thousand people open it, and all of them get the same answer. Building it a thousand times is waste.

## The idea
Keep the answer somewhere fast and hand out the copy.

\`\`\`
request -> in cache? -> yes -> return the copy
                     -> no  -> build it, store it, return it
\`\`\`

## The price
The copy can be old. Every cache is a decision about how old is acceptable. A blog post can be an hour old. A bank balance cannot be a minute old. Say the number out loud before you write the code.

## Clearing it
You can let copies expire after a set time, or delete them when the data changes. Expiry is simple and always a little stale. Deleting is fresh, but every place that changes the data must remember to do it. Many teams use both, so a forgotten delete repairs itself.

## The rush
A popular copy expires, and a thousand requests all rebuild it together. Let one request rebuild while the others get the old copy for a moment.

## Before you add one
Measure first. A missing index can look exactly like a need for a cache, and an index does not go stale.`,
    points: ["A cache trades freshness for speed", "Decide how old is acceptable before you code", "Check for a missing index first"],
    questions: [q("Name one thing in your project that is safe to cache, and one that is not. Why?", "Safe: read often, changed rarely, and harmless if a little old. Unsafe: personal data stored under a shared key, and anything used to make a money decision."), q("A user edits their name and still sees the old one. What happened, and what are two fixes?", "The copy was not cleared. Delete it when the name is saved, or keep the expiry short. For the person who made the change, you can also read past the cache."), q("Your cache server goes down. What should the app do?", "Go to the real source, more slowly, and protect it from the sudden load. The app should not fail only because the shortcut is gone.")] },
  { title: "What an index really does", read: `A table has a million users. You ask for one email address. Without help, the database reads every row.

## The idea
An index is a second, sorted list that points to the rows. Finding a word in a sorted list takes about 20 steps for a million entries, because each step throws away half. You already know this from binary search.

\`\`\`
no index:  1,000,000 rows read
index:     about 20 steps, then 1 row read
\`\`\`

## It is not free
Every insert, and every change to that column, must update the sorted list too. An index on every column makes writes slow and uses space.

## Order matters
An index on (city, age) is sorted by city first, then by age inside each city. It helps "city = Pune" and "city = Pune and age > 30". It does little for "age > 30" alone, just as a phone book sorted by surname does not help you find a first name.

## Do not guess
Databases can show the plan they used. Look for whether the whole table was read. Measure the time before and after, because an index that is never used only costs you.`,
    points: ["An index is a sorted list that points to rows", "Reads get faster, writes get slower", "In a two-column index, the first column leads"],
    questions: [q("Which search in your own project runs most often? Is there an index for it?", "Look at the filters and sorting in your most used screens. The columns there are the candidates, starting with the largest tables."), q("Why can an index on a true or false column be useless?", "If half the rows match, the database would visit half the table anyway. An index helps when it narrows the rows down to a few."), q("A query filters by status and sorts by date. Which index would you try, and why?", "One on (status, date). Rows with the same status sit together and are already in date order, so no separate sort is needed.")] },
  { title: "Passwords, sessions and tokens", read: `Login has two separate questions. Who are you? And what may you do? Mixing them up causes most security holes.

## Storing passwords
Never store the password. Store a slow, salted hash made for passwords, such as bcrypt or Argon2. Slow is the point: a login takes a fraction of a second, but guessing billions of passwords takes years. The salt is random for each user, so two people with the same password have different hashes.

## Staying logged in
**Session:** the server keeps a record, and the browser holds a random id. Logging someone out means deleting the record.

**Token:** the server signs a small note that says who you are. No record is needed, so it is easy to share between services. It also stays valid until it expires, so taking it back is hard.

## The mistake that keeps happening
A user opens /orders/41, changes it to /orders/42, and sees a stranger's order. The server checked that they were logged in. It never checked that order 42 was theirs.

\`\`\`
wrong:  find order where id = 42
right:  find order where id = 42 and owner = me
\`\`\``,
    points: ["Who you are and what you may do are two checks", "Hash passwords slowly, with a salt", "Every query for private data includes the owner"],
    questions: [q("In your project, choose one route with an id in its address. What stops someone from changing the id?", "The answer should be a line of server code that compares the owner or role. If the answer is \"nobody knows the ids\", there is no protection."), q("An employee leaves today. How do you end their access with sessions, and with tokens?", "With sessions, delete their records. With tokens, keep them short-lived and check a blocked list, or change the user's token version."), q("Why is a fast hash a bad choice for passwords?", "Fast for you is also fast for an attacker with the stolen list. A slow hash makes each guess expensive.")] },
  { title: "When something fails halfway", read: `An order needs three things: take the money, reduce the stock, send an email. The server stops after the first one. What is true now?

## Together or not at all
If the steps all live in one database, put them in one transaction. Either every change is saved or none is.

## When a step is outside
An email service or a payment company is not part of your transaction. You cannot undo a sent email. So save what must happen, in the same transaction as the order, and do it afterwards.

\`\`\`
transaction: save order + save "send email" task
worker:      read task -> send -> mark as sent
\`\`\`

If the worker stops after sending and before marking, it will send again. That is why the step it performs should be safe to repeat.

## Errors people see
Say what happened and what to do next. "Something went wrong" makes people press the button five more times. "Your payment went through and your email is on its way" does not.

## Errors you see
Log enough to follow one request from start to end: its id, the user, the step and the reason. Never log passwords, tokens or card numbers.`,
    points: ["Changes in one database belong in one transaction", "Save outside work as a task, then do it", "Tasks may run twice, so make them safe to repeat"],
    questions: [q("Find an action in your project with more than one step. What is left behind if it stops in the middle?", "Name the exact state: a row without its partner, a file without a record, a charge without an order. That state is the bug to design away."), q("Why not send the email first and save the order after?", "If the save fails, the person has an email about an order that does not exist. A missing email is easy to fix, a false one is not."), q("Which errors should be retried automatically, and which should not?", "Retry problems that pass, such as timeouts and busy servers, with growing waits. Do not retry wrong input or a refused card, because the answer will not change.")] },
  { title: "Doing many things at once", read: `A page needs a user, their orders and the weather. Each takes one second.

\`\`\`
one by one:  1 + 1 + 1 = 3 seconds
together:    the slowest one = 1 second
\`\`\`

## Waiting is not working
Most web code spends its time waiting for a network or a disk. While one request waits, the same process can serve others. That is what async code gives you. It does not make the processor faster, so heavy calculation still blocks everyone.

## When not to run together
If step two needs the answer from step one, they must go in order. If ten thousand tasks start together, you flood the database and everything slows down. Use a limit, such as ten at a time.

## One hundred small trips
A list shows 100 posts and then asks for each author separately. That is 101 trips to the database. Each is fast, and the page is slow. Ask for all the authors in one query instead. This is called the N+1 problem, and it hides well because every single query looks fine.

## Say it in two sentences
Run independent waits together, with a limit. Before that, check whether you need so many trips at all.`,
    points: ["Async helps with waiting, not with calculating", "Limit how many tasks run together", "Look for one query per row, and join them into one"],
    questions: [q("Find a place in your project that waits for things one after another. Could they run together?", "They can if none needs another's answer. Name what happens when one fails, because running together changes that too."), q("How would you notice an N+1 problem without reading the code?", "Count the queries for one page. If the number grows with the number of rows on the screen, you found it."), q("One of three parallel calls fails. Should the page fail?", "It depends on which one. A page can live without the weather, but not without the user. Decide for each part.")] },
  { title: "Tests that earn their place", read: `A test is a question you never have to ask by hand again. The best ones protect behaviour that would hurt if it broke.

## What to test first
Money, permissions, dates, and any bug that already happened once. Leave out things the framework already guarantees.

## A useful shape
\`\`\`
given  a cart with 2 items at 100
when   a 10% code is applied twice
then   the total is 180, not 162
\`\`\`

The name of a test should say what must stay true. "Applies a code only once" helps whoever breaks it next year. "Test 4" does not.

## Edges find bugs
Try nothing, one, many, the exact limit, one over the limit, the same request twice, and two at the same time. Most real bugs live there and not in the normal case.

## A warning about fake parts
Replacing the database with a pretend one makes tests fast. It also means the test passes when your real query is wrong. Keep a few tests that use the real thing.

## Check the test itself
Break the code on purpose. If the test still passes, it was not testing anything.`,
    points: ["Test money, permissions, dates and old bugs first", "The edges matter more than the normal case", "Break the code once to prove the test works"],
    questions: [q("Which single rule in your project would cost the most if it broke? Write the test in words.", "Use given, when, then. The \"then\" should be an exact value or state, not \"it works\"."), q("Your tests all pass and a user still found a bug. What do you do first?", "Write a test that fails because of the bug, then fix the code until it passes. Now the bug cannot return quietly."), q("Why can 100% coverage still miss bugs?", "Coverage says a line ran, not that its result was checked, and it says nothing about cases the code never thought of.")] },
  { title: "Finding a bug on purpose", read: `Guessing sometimes works, and it teaches you nothing. A method works every time.

## The method
1. Make it happen again. Write down the exact steps.
2. Say what you expected and what you got.
3. Cut the problem in half. Is the data already wrong before this line, or only after?
4. Change one thing at a time.
5. Explain why the fix works. If you cannot, you hid the bug.

Step three is binary search again. Twenty possible places need about five checks.

## Read the error
The first line usually says what, and the first line that names your own file says where. People often skip the message and start editing.

## What changed?
If it worked yesterday, the list of changes since yesterday is short. Look at the last commits, the last settings, and the last data.

## Asking for help
Good questions have the steps, the expected result, the actual result, and what you already ruled out. Writing one often solves the problem before you send it.

## After the fix
Ask what would have caught it earlier. A test, a clearer message, or a check on the input. That is the part that makes a team better.`,
    points: ["Reproduce first, change later", "Halve the search space at every step", "A fix you cannot explain is not finished"],
    questions: [q("Describe the hardest bug you fixed. What was the real cause, and how did you know?", "A strong answer separates the symptom from the cause and names the evidence. This is also a common interview question, so keep this answer."), q("A bug happens only sometimes. What are three likely reasons?", "Timing between two requests, data that only some users have, and something left over from an earlier run, such as a cache."), q("Why change only one thing at a time?", "If you change three things and it works, you do not know which one mattered, and the other two may have added new problems.")] },
  { title: "Queues, and work that can wait", read: `A person uploads a video. Processing takes four minutes. Should their browser wait?

## The idea
Accept the work, write it down, answer at once, and do it later.

\`\`\`
upload -> save task in queue -> "We are on it"
                 |
              worker -> process -> mark done -> notify
\`\`\`

## What you gain
The page stays fast. A sudden rush makes the queue longer and not the server slower. If a worker stops, the task is still in the list.

## What you take on
**Repeats.** Most queues promise to deliver at least once, so a task can arrive twice. Make the work safe to repeat.

**Order.** With several workers, a later task can finish first.

**Poison.** One broken task can fail forever. After a few tries, move it to a separate list and tell a person.

**Visibility.** Nobody sees an error in the background. Watch how many tasks wait and how old the oldest one is.

## When you do not need one
If the work takes a tenth of a second, just do it. A table with a status column and a small worker is a fine first queue.`,
    points: ["Answer fast, do slow work later", "Tasks can arrive twice and out of order", "Watch the age of the oldest waiting task"],
    questions: [q("Which slow thing in your project could move to a queue? What would the person see while they wait?", "Emails, reports, images and calls to other services are typical. The screen needs a clear state such as \"being prepared\", and a way to learn that it is done."), q("The queue grows all day and never empties. What does that tell you?", "Work arrives faster than it is done. Add workers, make each task cheaper, or accept less. Waiting will not fix it."), q("How do you stop one bad task from blocking the rest?", "Limit the retries, wait longer between them, then move it aside for a person to look at.")] },
  { title: "Explaining your work to a stranger", read: `Good work that you cannot explain counts for little in an interview, a review, or a pay discussion.

## Four parts, in this order
**Problem.** Who had trouble, and what did it cost them? "The search page took nine seconds and people left."

**Choice.** What did you pick, and what did you reject? Saying the rejected option shows that you decided and did not copy.

**Work.** What did you do yourself? Say "I" for your part and "we" for the team's part. If an AI wrote the first version, say so, and explain what you checked and changed.

**Result.** One number, and how you measured it. If you have no number, say what became possible.

## Two minutes, then stop
Give the short version and let them ask. The questions show what they care about.

## Prepare for "why"
Expect "why not the other way?" three times in a row. If you reach "I do not know", that is an honest answer. Follow it with how you would find out.

## Never inflate
One made-up detail, once noticed, makes every true line doubtful. A small true story beats a big vague one.`,
    points: ["Problem, choice, work, result", "Name what you rejected and why", "Be exact about your own part"],
    questions: [q("Write the four parts for your strongest piece of work, one or two sentences each.", "Check that the problem names a person or a cost, the choice names an alternative, and the result has a number or a clear change."), q("What is the hardest \"why\" someone could ask about it? Answer it.", "Usually it is about the simplest alternative: why not do nothing, or use a ready-made tool? A good answer names the limit that ruled it out."), q("What would you do differently today?", "Pick something real but not careless. Say what you learned that you did not know then.")] },
];

/** For any subject: explaining from memory shows the gaps that reading hides. */
export const teachBack = (topic) => ({
  title: `Teach it back: ${topic}`,
  read: `Reading feels like learning because everything looks familiar. Explaining shows what you really know.

## How to do it
1. Close every book and tab about ${topic}.
2. Write or say an explanation for a friend who has never heard of it. Use short words.
3. Mark each place where you stop, guess, or hide behind a big word.
4. Open your notes for those places only. Then explain it again.

## Make it concrete
Every idea needs one example with real numbers, names or sentences. If you cannot find an example, you know the words and not yet the idea.

## Connect it
Say what this helps you do, and what it is easily confused with. Exams and interviews love the border between two similar ideas.`,
  points: ["Explain first, look things up second", "One concrete example for every idea", "Know what it is easily confused with"],
  questions: [
    q(`Explain ${topic} to a friend who has never heard of it, in five sentences or fewer.`, ""),
    q("Give one example of your own. Not the one from your book.", ""),
    q("Where did you get stuck or guess? What will you look up?", ""),
  ],
});
