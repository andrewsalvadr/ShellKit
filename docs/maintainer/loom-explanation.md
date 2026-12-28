# Two to three minute walkthrough

The spoken text is about 370 words. Read it in your own words. Before recording, run each command once and enlarge the terminal font.

**0:00 · Show the README**

Hi, I'm Andrew. This is ShellKit, an open-source JavaScript framework I'm building for business automation.

Here's the problem. Every time you automate something for a company, you build the same things again. You connect an API, check who is allowed to do what, run a job on a timer, and maybe let an AI assistant help. ShellKit gives you those common parts, and you add the business rules.

**0:30 · Run `node examples/plug-and-play.js`**

I think of it like building blocks. These are four small applications made from the same blocks. The first one is only a report on a timer. There's no AI in it. The second is the same report with a different data source. Then two assistants, and then one of them switched off.

At the end I remove a block that something still needs. ShellKit doesn't start and fail later. It tells me which agent needs which block.

**1:05 · Run `node examples/existing-business-api.js`**

Here a small local server plays the role of a company's existing system. I ask for today's revenue directly, and then a simulated AI agent asks for it.

The important part is that the AI only makes a suggestion. ShellKit checks the permission and the input, and the company's API supplies the number. The AI never sees the password. You can also see two refused calls, and the company received only two requests.

**1:40 · Run `node examples/approvals.js`**

Some actions shouldn't happen automatically. This one wants to send a message, so it waits for a person. The approval is for this exact message. If someone changes it, the approval no longer counts. The delivery here is simulated.

**2:05 · Show `docs/module-matrix.md`**

I also wanted other developers to be able to understand it, so each block is documented with what it needs and what stops working if you remove it.

**2:20 · Close**

This is an early version. It runs in one process, and the examples use simulated services. My next project is a private demo of a virtual company with ads, payments and reports built on top of it.

Thanks for watching.
