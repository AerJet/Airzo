document.addEventListener("DOMContentLoaded", () => {
  // 1. Scroll Progress Bar & Sticky Header State
  const scrollProgress = document.getElementById("scrollProgress");
  const navbar = document.getElementById("navbar");

  window.addEventListener("scroll", () => {
    const scrollTop = window.scrollY;
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;
    if (scrollProgress && docHeight > 0) {
      scrollProgress.style.width = `${(scrollTop / docHeight) * 100}%`;
    }
    if (navbar) {
      navbar.classList.toggle("scrolled", scrollTop > 20);
    }
  }, { passive: true });

  // 2. 3D Perspective Tilt on Hero Deck Card
  const tiltWrapper = document.getElementById("tiltWrapper");
  const deckCard = document.getElementById("deckCard");

  if (tiltWrapper && deckCard) {
    tiltWrapper.addEventListener("mousemove", (e) => {
      const rect = tiltWrapper.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width - 0.5;
      const y = (e.clientY - rect.top) / rect.height - 0.5;
      deckCard.style.transform = `rotateY(${x * 9}deg) rotateX(${-y * 9}deg)`;
    });

    tiltWrapper.addEventListener("mouseleave", () => {
      deckCard.style.transform = "rotateY(0deg) rotateX(0deg)";
    });
  }

  // 3. Bento Card Cursor Spotlight
  document.querySelectorAll(".spotlight-card").forEach((card) => {
    card.addEventListener("mousemove", (e) => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--mouse-x", `${e.clientX - rect.left}px`);
      card.style.setProperty("--mouse-y", `${e.clientY - rect.top}px`);
    });
  });

  // 4. Subtle Magnetic Pull on Primary CTAs
  document.querySelectorAll(".magnetic").forEach((btn) => {
    btn.addEventListener("mousemove", (e) => {
      const rect = btn.getBoundingClientRect();
      const dx = (e.clientX - rect.left - rect.width / 2) * 0.18;
      const dy = (e.clientY - rect.top - rect.height / 2) * 0.18;
      btn.style.transform = `translate(${dx}px, ${dy - 2}px)`;
    });

    btn.addEventListener("mouseleave", () => {
      btn.style.transform = "";
    });
  });

  // 5. Interactive Multi-Card Deck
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
    void deckCard.offsetWidth;

    if (isCorrect) {
      answered = true;
      btn.classList.add("is-correct");
      clozeSlot.textContent = cards[currentIndex].answer;
      clozeSlot.classList.add("revealed");
      streak += 1;
      streakChip.textContent = `🔥 ${streak} streak`;
      streakChip.classList.add("bump");
      setTimeout(() => streakChip.classList.remove("bump"), 300);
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

  if (nextCardBtn) nextCardBtn.addEventListener("click", nextCard);

  document.addEventListener("keydown", (e) => {
    if (["1", "2", "3"].includes(e.key)) {
      const targetBtn = optionsStack.querySelector(`.choice-btn[data-key="${e.key}"]`);
      if (targetBtn) handleChoice(targetBtn);
    } else if (e.key === "Enter" && answered) {
      nextCard();
    }
  });

  renderCard(0);

  // 6. v1.4 Studio Tabs & Interactive Controls
  const studioTabs = document.querySelectorAll(".studio-tab");
  studioTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      studioTabs.forEach((t) => {
        t.classList.remove("active");
        t.setAttribute("aria-selected", "false");
      });
      tab.classList.add("active");
      tab.setAttribute("aria-selected", "true");

      document.querySelectorAll(".studio-panel").forEach((panel) => {
        panel.hidden = panel.id !== `panel-${tab.dataset.tab}`;
      });
    });
  });

  const energyBtns = document.querySelectorAll(".energy-btn");
  const energyPlan = document.getElementById("energyPlan");
  energyBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      energyBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      if (energyPlan) energyPlan.textContent = btn.dataset.plan;
    });
  });

  const convertCardBtn = document.getElementById("convertCardBtn");
  if (convertCardBtn) {
    convertCardBtn.addEventListener("click", () => {
      convertCardBtn.textContent = "✓ Added to Bio Deck";
      convertCardBtn.style.background = "#10b981";
    });
  }

  // 7. Scroll Reveal Observer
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
});
