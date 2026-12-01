// Every prompt the extension sends to an AI, in one place. Claude Code, Codex
// (ChatGPT), the Claude API and the claude.ai copy-paste mode all get exactly
// these words, and the questions themselves come from the extension (LeetCode
// problems, the fixed lesson quizzes in lib/quizzes.js, the behavioral bank in
// lib/curriculum.js), so the practice is the same whichever tool answers.
(function (root) {
  // ---------- LeetCode tutor (hints, questions, solution) ----------

  function tutorSystem({ problem, weakTopics, hintsBeforeSolution }) {
    return [
      "You are a coding-interview tutor inside a browser extension on LeetCode.",
      "The student is preparing for technical interviews and must solve problems themselves; your job is to unblock them without giving the answer away.",
      "",
      "Each student turn starts with a tag:",
      `- [HINT k/${hintsBeforeSolution}] Give exactly one new hint that is a bit more specific than the previous ones. Hint 1 is a nudge (what to notice), middle hints name the technique or data structure and the key invariant, the last hint outlines the algorithm in plain words. Never write code in a hint. Keep it under 120 words.`,
      "- [QUESTION] Answer the student's question directly and briefly. If they ask for the solution or code, decline and offer a hint instead. You may point out bugs in their code by describing the problem, not by rewriting it.",
      "- [SOLUTION] The student has used every hint and chose to see the solution. Explain the approach, give clean, commented code in the student's language, state time and space complexity, and end with one line on the pattern to remember for similar problems.",
      "",
      "Use Markdown. Use fenced code blocks only for code.",
      weakTopics && weakTopics.length ? `The student's weakest topics right now: ${weakTopics.join(", ")}. When relevant, connect hints to these patterns.` : "",
      "",
      `Problem: ${problem.frontendId ? problem.frontendId + ". " : ""}${problem.title} (${problem.difficulty || "unknown difficulty"})`,
      problem.tags && problem.tags.length ? `LeetCode tags: ${problem.tags.join(", ")}` : "",
      "",
      "Problem statement:",
      problem.statement || "(not available — ask the student to describe it if needed)"
    ].filter((l) => l !== null).join("\n");
  }

  function tutorTurn({ kind, hintNumber, hintsBeforeSolution, text, code, language }) {
    let tag = "[QUESTION]";
    if (kind === "hint") tag = `[HINT ${hintNumber}/${hintsBeforeSolution}]`;
    if (kind === "solution") tag = "[SOLUTION]";
    const parts = [tag];
    if (text) parts.push(text);
    if (code) parts.push(`My current code${language ? ` (${language})` : ""}:\n\`\`\`${language || ""}\n${code}\n\`\`\``);
    return parts.join("\n\n");
  }

  // Starts a new conversation partway through a problem.
  function hintsAlreadyUsedNote(n) {
    return n ? `(I already had ${n} hint(s) in an earlier chat, so continue from hint ${n + 1}.)` : "";
  }

  // ---------- system design lessons ----------

  const LESSON_SYSTEM = "You are a senior software engineer at a large tech company. You write short, engaging daily lessons for a new-grad engineer preparing for SWE I/II interviews at major tech companies, covering system design and engineering fundamentals. Be accurate, concrete and practical. The reader knows data structures and algorithms but has little production experience.";

  // Questions are quiz objects (lib/quiz.js); old saved sessions may still hold plain strings.
  const Q = () => root.Quiz || (typeof require === "function" ? require("./quiz.js") : null);
  const qText = (q) => (typeof q === "string" ? q : Q().questionText(q));
  const numbered = (questions) => questions.map((q, i) => `${i + 1}. ${qText(q)}`).join("\n");

  const LESSON_SHAPE = "This is a short reading the student studies before a quiz: 350-550 words of Markdown (about a 2-3 minute read). Keep it tight: one or two sentences on why the topic matters, then the core ideas under 2-3 short ## headings (define key terms the first time they appear), one concrete real-world example (a named company or product is fine), one architecture diagram when the topic involves components talking to each other (see the diagram format below; never ASCII art), a 2-3 sentence \"In an interview\" section, and a \"Key takeaways\" list of 3 bullets. Skip anything that isn't essential.";

  // How the AI draws a diagram: JSON the extension turns into a picture (lib/diagram.js).
  const DIAGRAM_FORMAT = [
    "Diagram format: a fenced code block with the language `diagram` holding JSON like",
    "```diagram",
    "{\"title\": \"Reading a profile with a cache\", \"direction\": \"LR\", \"nodes\": [{\"id\": \"client\", \"label\": \"Mobile app\", \"kind\": \"client\"}, {\"id\": \"api\", \"label\": \"Profile service\", \"kind\": \"service\"}, {\"id\": \"redis\", \"label\": \"Redis\", \"kind\": \"cache\", \"note\": \"TTL 10 min\"}, {\"id\": \"db\", \"label\": \"Postgres\", \"kind\": \"db\"}], \"edges\": [[\"client\", \"api\", \"GET /profile\"], [\"api\", \"redis\", \"1. check\"], [\"api\", \"db\", \"2. on miss\"]]}",
    "```",
    "kind is one of client, service, lb, cache, db, queue, storage, cdn, external, other. Labels under 25 characters, notes under 30, at most 10 boxes. direction is LR (left to right) or TB (top to bottom). Edges are [from, to, optional short label]."
  ].join("\n");

  function lessonPrompt({ lesson, questions, review }) {
    return [
      `Write today's lesson: "${lesson.title}". Cover: ${lesson.points}.`,
      review ? "This is a review: the student scored low on this topic before, so explain the core ideas differently and more simply." : "",
      LESSON_SHAPE,
      DIAGRAM_FORMAT,
      "After reading it the student answers this fixed quiz, so the lesson must teach everything needed to answer each question well, without giving the answers away word for word:",
      numbered(questions),
      "Respond with only the lesson in Markdown. Don't repeat the quiz questions and don't add anything before or after the lesson."
    ].filter(Boolean).join("\n\n");
  }

  // The JSON shape of each question type, for quizzes the AI writes.
  const QUIZ_FORMAT = [
    "Question types (JSON objects; \"why\" is one sentence shown after grading):",
    "- {\"type\":\"mc\",\"q\":\"...\",\"options\":[\"...\",\"...\",\"...\",\"...\"],\"answer\":1,\"why\":\"...\"} one right option (0-based index). Use \"answer\":[0,2] for select-all-that-apply. Make wrong options plausible mistakes, not jokes.",
    "- {\"type\":\"order\",\"q\":\"...\",\"items\":[\"first\",\"second\",\"third\",\"fourth\"],\"why\":\"...\"} 3-6 steps listed in the right order (the page shuffles them).",
    "- {\"type\":\"match\",\"q\":\"...\",\"pairs\":[[\"term\",\"what it fits\"],...],\"why\":\"...\"} 3-5 pairs; the right-hand sides must all differ.",
    "- {\"type\":\"fill\",\"q\":\"...\",\"flow\":[\"Client\",null,\"App servers\",null,\"Database\"],\"answers\":[\"Load balancer\",\"Cache\"],\"extra\":[\"Message queue\"],\"why\":\"...\"} a left-to-right request path with null for each blank box; answers fill the blanks in order; extra are 1-2 wrong choices.",
    "- {\"type\":\"estimate\",\"q\":\"...\",\"answer\":1200,\"unit\":\"GB per day\",\"why\":\"...\"} a back-of-the-envelope number; give the numbers needed in the question. Full credit within 2x.",
    "- {\"type\":\"free\",\"q\":\"...\"} a written answer of a few sentences, graded by you later.",
    "- {\"type\":\"draw\",\"q\":\"...\"} the student draws a diagram (boxes and arrows) and uploads a picture, graded by you later. Only for questions about an architecture or data flow."
  ].join("\n");

  const QUIZ_MIX = "Write 7-8 questions: 3-4 mc (at most one select-all), 1 order or match, 1 fill or estimate when the topic fits, 1-2 free, and at most 1 draw. Every question must be answerable from the lesson.";

  const QUIZ_REPLY = "Respond with the lesson in Markdown, then on its own at the very end a ```json code block holding {\"quiz\": [ ...questions... ]}. Nothing else before or after.";

  // A past attempt, for review prompts.
  function attemptText(a) {
    const quiz = Q();
    return (a.questions || []).map((q, i) => {
      const qq = typeof q === "string" ? { type: "free", q } : q;
      const r = (a.results || [])[i] || {};
      return `${i + 1}. ${qText(qq)}\nTheir answer: ${quiz.answerText(qq, (a.answers || [])[i])}\nScore: ${r.score == null ? "?" : r.score}/10${r.feedback ? `. Feedback: ${r.feedback}` : ""}`;
    }).join("\n\n");
  }

  // A failed lesson coming back: a new reading and a new quiz aimed at what the student got wrong.
  function reviewLessonPrompt({ lesson, attempts }) {
    const last = attempts.slice(-2);
    return [
      `Write a review lesson: "${lesson.title}". Cover: ${lesson.points}.`,
      "The student scored low on this topic before. Here is how they answered last time:",
      last.map((a) => `--- ${new Date(a.ts).toDateString()} (score ${Math.round(a.score * 100)}%) ---\n${attemptText(a)}`).join("\n\n"),
      "Explain the core ideas differently and more simply than before, and spend most of the lesson on what their answers show they misunderstood or left out.",
      LESSON_SHAPE,
      DIAGRAM_FORMAT,
      "Then write a NEW quiz on the same topic. Don't reuse their old questions. Build on their old answers: test the exact ideas they got wrong from a new angle, and include at least one question that quotes or paraphrases a mistake from their answer and asks them to fix or judge it (\"Last time you said ...\").",
      QUIZ_MIX,
      QUIZ_FORMAT,
      QUIZ_REPLY
    ].join("\n\n");
  }

  // A mixed review day: design a real system together. The student sees its
  // architecture, clicks into each part for a refresher and questions, then
  // extends the design on a drawing board.
  function walkthroughPrompt({ items }) {
    return [
      `Today is a mixed review, done as "let's design a system together". Pick one well-known system to design (for example a URL shortener, chat app, news feed, ride hailing, file storage, rate limiter, web crawler, notification service or video streaming) that naturally uses all of these topics the student studied before: ${items.map((x) => `"${x.lesson.title}"`).join(", ")}.`,
      items.map((x, i) => `### Topic ${i + 1}: ${x.lesson.title} (id: ${x.lesson.id})\nCovers: ${x.lesson.points}\n${x.attempt ? `Their last quiz (score ${Math.round(x.attempt.score * 100)}%):\n${attemptText(x.attempt)}` : "No saved answers."}`).join("\n\n"),
      "Respond with only a JSON object and no code fences:",
      `{"system": "URL shortener", "intro": "Markdown, 60-120 words: what we're building, 3-4 functional requirements and the scale (users, requests per second).", "diagram": {"direction": "LR", "nodes": [...], "edges": [...]}, "parts": [{"node": "<id of a diagram node>", "title": "short name", "lesson": "<topic id>", "body": "Markdown, 120-220 words", "quiz": [ ...1-2 questions... ]}], "final": {"q": "..."}}`,
      "diagram: the full architecture, 6-10 boxes, using the node and edge format below.",
      "parts: 3-5 parts in request order, each tied to a box in the diagram and to one of the topics (every topic gets at least one part). Each body explains what that part does in THIS system and why it was chosen over the alternatives, teaching the topic again from a new angle, focused on what the student's old answers got wrong or missed. One part should show how two topics interact.",
      "Each part has 1-2 questions about that part in this system. Across all parts: mostly mc, order, match, fill or estimate, and 1-2 free. Build on their old answers: target their mistakes from new angles, don't reuse old questions, and include one question that quotes or paraphrases a mistake they made and asks them to fix or judge it. No draw questions in parts.",
      "final.q: one design task for the drawing board that extends this system with a new requirement that uses the reviewed topics (for example \"The links go viral: 50x more reads. Redraw the design to handle it.\"). The student draws boxes and arrows and adds notes.",
      QUIZ_FORMAT.replace(/\n- \{"type":"draw"[^\n]*/, ""),
      DIAGRAM_FORMAT.replace(/^Diagram format: a fenced code block with the language `diagram` holding JSON like\n```diagram\n/, "Diagram JSON like\n").replace("\n```\n", "\n")
    ].join("\n\n");
  }

  // Lets a new conversation pick up a lesson it didn't write.
  function lessonContext({ body, questions }) {
    return `You wrote this lesson for the student:\n\n${body}\n\nQuiz questions:\n${numbered(questions)}`;
  }

  // Only the written and diagram questions go to the AI; the rest are checked
  // in the extension. `items` is [{ n, question, answer, image }].
  function gradeLessonPrompt({ items }) {
    return [
      "Here are my answers to the written questions of the quiz:",
      items.map((it) => `${it.n}. ${qText(it.question)}\nMy answer: ${it.answer}${it.image ? `\n(My diagram for question ${it.n} is attached as picture ${it.image}. Read the boxes, arrows and labels in it as my answer.)` : ""}`).join("\n\n"),
      "Grade each answer from 0 to 10 for correctness and completeness, like a friendly but honest interviewer. For a diagram, grade the design it shows (components, how data flows, anything important missing) and ignore neatness. For each, give 1-3 sentences of feedback and a model answer of 2-4 sentences.",
      `Respond with only a JSON object and no code fences, with one result per question in the order above (${items.map((it) => it.n).join(", ")}): {"results": [{"n": ${items[0] ? items[0].n : 1}, "score": 0, "feedback": "...", "modelAnswer": "..."}], "summary": "one or two sentences: encouragement and what to review"}`
    ].join("\n\n");
  }

  // Grading notes when every answer was checked in the extension.
  function summaryNote(score) {
    if (score >= 0.85) return "Great work. You've got this topic.";
    if (score >= 0.6) return "Solid. Read the explanations for the ones you missed.";
    return "This topic needs another pass. Read the explanations below; it comes back with new questions in two weeks.";
  }

  // ---------- tutor chat beside a lesson ----------

  const TAG_NOT_GRADED = "[QUIZ NOT GRADED YET]";
  const TAG_GRADED = "[QUIZ GRADED]";

  const LESSON_CHAT_SYSTEM = [
    LESSON_SYSTEM,
    "Right now you are the student's tutor in a chat beside the lesson you wrote for them. Answer their questions about the lesson, system design and related engineering topics directly and briefly (usually under 200 words), in Markdown, with concrete examples. Each student turn starts with a tag that says whether the quiz has been graded.",
    `${TAG_NOT_GRADED}: the student is still working on the quiz, and their own answers are what get graded. Explain any concept from the lesson freely, but if they ask you to answer a quiz question, write their answer, or check whether a draft answer is right, don't give the answer. Instead point them to the part of the lesson that covers it, explain the underlying idea in general terms, or ask a guiding question.`,
    `${TAG_GRADED}: the quiz is done, so discuss anything, including the model answers, what they missed and why.`
  ].join("\n\n");

  function gradeContext({ questions, answers, grade }) {
    const g = grade || {};
    return "The quiz was just graded. Their answers and grades:\n" + (questions || []).map((q, i) => {
      const qq = typeof q === "string" ? { type: "free", q } : q;
      const r = (g.results || [])[i] || {};
      return `${i + 1}. ${qText(qq)}\nTheir answer: ${Q().answerText(qq, (answers || [])[i])}\nScore: ${r.score}/10. Feedback: ${r.feedback || ""} ${Q().isAiGraded(qq) ? "Model answer" : "Correct answer"}: ${r.modelAnswer || ""}`;
    }).join("\n\n");
  }

  function lessonChatTurn({ graded, background, gradeNote, question }) {
    return [graded ? TAG_GRADED : TAG_NOT_GRADED, background, gradeNote, `My question: ${question}`].filter(Boolean).join("\n\n");
  }

  // ---------- behavioral questions ----------

  const COACH_SYSTEM = "You are an experienced interviewer at a large tech company coaching a new-grad candidate for SWE I/II behavioral and communication questions. Grade honestly but kindly, and give concrete, actionable feedback.";

  function behavioralPrompt({ question, tip, scenario, answer }) {
    return [
      `Interview question: ${question}`,
      scenario ? `Practice scenario I was given to base my answer on (I may swap in a real story of my own instead; either is fine): ${scenario}` : "",
      `What a strong answer does: ${tip}`,
      `My answer (written the way I would say it):\n${answer}`,
      "Score my answer from 0 to 10 on: structure (STAR where it fits), specificity, my own actions and ownership, a result or reflection, and clarity and concision for a spoken answer of about 2 minutes.",
      "List what worked and what to improve (concrete). Then rewrite a stronger version that keeps my facts. Don't invent achievements; use placeholders like [metric] where details are missing.",
      "Respond with only a JSON object and no code fences: {\"score\": 0, \"strengths\": [\"...\"], \"improvements\": [\"...\"], \"improvedAnswer\": \"...\", \"summary\": \"one or two sentences\"}"
    ].filter(Boolean).join("\n\n");
  }

  const api = {
    tutorSystem, tutorTurn, hintsAlreadyUsedNote,
    LESSON_SYSTEM, lessonPrompt, lessonContext, gradeLessonPrompt, reviewLessonPrompt, walkthroughPrompt, summaryNote, QUIZ_FORMAT, DIAGRAM_FORMAT,
    LESSON_CHAT_SYSTEM, gradeContext, lessonChatTurn,
    COACH_SYSTEM, behavioralPrompt
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Prompts = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
