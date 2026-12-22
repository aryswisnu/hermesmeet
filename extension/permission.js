document.querySelector("button").onclick = async () => {
  const output = document.querySelector("#result");
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    output.textContent = "Ready. Return to Meet and reopen Hermes Meet.";
  } catch (e) {
    output.textContent = e.message;
  }
};
