document.addEventListener("DOMContentLoaded", () => {
  // Multi-card interactive deck
  const cards = [
    {
      file: "📄 Bio_Lecture_04.pdf",
      before: "The ",
      answer: "ATP Synthase",
      after: " pumps protons across the inner mitochondrial membrane to generate ATP.",
      choices: ["RNA Polymerase", "ATP Synthase", "Helicase"]
    },
    {
      file: "🎥 CS101_Algorithms.mp4",
      before: "Binary search runs in ",
      answer: "O(log n)",
      after: " worst-case time complexity on a sorted array.",
      choices: ["O(n²)", "O(n)", "O(log n)"]
    },
    {
      file: "📝 Psych_Notes.md",
      before: "Testing yourself instead of rereading is known as the ",
      answer: "testing effect",
      after: " in cognitive psychology.",
      choices: ["testing effect", "halo effect", "spacing bias"]
    }
  ];

  let currentIndex = 0;
  let streak = 12;
  let answered = false;

  const deckCard = document.getElementById("deckCard");
  const fileChip = document.querySelector(".file-chip");
  const streakChip = document.getElementById("streakChip");
  const questionText = document.getElementById("questionText");
  const optionsStack = document.getElementById("optionsStack");
  const statusMsg = document.getElementById("statusMsg");
  const nextCardBtn = document.getElementById("nextCardBtn");

  function renderCard(index) {
    const card = cards[index];
    answered = false;
    fileChip.textContent = card.file;
    nextCardBtn.hidden = true;
    statusMsg.textContent = "Press 1, 2, or 3 to answer";

    questionText.innerHTML = `${card.before}<span class="cloze-blank" id="clozeSlot">[ &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; ]</span>${card.after}`;

    optionsStack.innerHTML = card.choices
      .map((choice, i) => {
        const isCorrect = choice === card.answer;
        return `
          <button class="choice-btn" data-key="${i + 1}" data-correct="${isCorrect}">
            <kbd>${i + 1}</kbd>
            <span>${choice}</span>
          </button>
        `;
      })
      .join("");

    optionsStack.querySelectorAll(".choice-btn").forEach((btn) => {
      btn.addEventListener("click", () => handleChoice(btn));
    });
  }

  function handleChoice(btn) {
    if (answered) return;
    const isCorrect = btn.dataset.correct === "true";
    const clozeSlot = document.getElementById("clozeSlot");

    deckCard.classList.remove("pop", "shake");
    void deckCard.offsetWidth; // trigger reflow for animation replay

    if (isCorrect) {
      answered = true;
      btn.classList.add("is-correct");
      clozeSlot.textContent = cards[currentIndex].answer;
      clozeSlot.classList.add("revealed");
      streak += 1;
      streakChip.textContent = `🔥 ${streak} streak`;
      statusMsg.textContent = "Nice. Press Enter for next card.";
      nextCardBtn.hidden = false;
      deckCard.classList.add("pop");
    } else {
      btn.classList.add("is-wrong");
      statusMsg.textContent = "Close—try another key.";
      deckCard.classList.add("shake");
    }
  }

  function nextCard() {
    currentIndex = (currentIndex + 1) % cards.length;
    renderCard(currentIndex);
  }

  if (nextCardBtn) {
    nextCardBtn.addEventListener("click", nextCard);
  }

  // Keyboard shortcuts (1, 2, 3, Enter)
  document.addEventListener("keydown", (e) => {
    if (["1", "2", "3"].includes(e.key)) {
      const targetBtn = optionsStack.querySelector(`.choice-btn[data-key="${e.key}"]`);
      if (targetBtn) handleChoice(targetBtn);
    } else if (e.key === "Enter" && answered) {
      nextCard();
    }
  });

  renderCard(0);

  // Scroll reveal observer
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("visible");
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.12 }
  );

  document.querySelectorAll(".reveal").forEach((el) => observer.observe(el));

  // Route handlers
  ["getStartedBtn", "heroStartBtn", "bottomStartBtn"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("click", () => (window.location.href = "/signup"));
  });

  const loginBtn = document.getElementById("loginBtn");
  if (loginBtn) loginBtn.addEventListener("click", () => (window.location.href = "/login"));
});
