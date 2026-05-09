const listEl = document.getElementById("submissionsList");
const statusEl = document.getElementById("teacherStatus");
const refreshButton = document.getElementById("refreshButton");
const countBadge = document.getElementById("countBadge");

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatDate(dateString) {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", { hour12: false });
}

function renderList(items) {
  listEl.innerHTML = "";
  countBadge.textContent = String(items.length);

  if (!items.length) {
    statusEl.textContent = "暂无提交。让学生在学生端填写组名并点击提交即可。";
    return;
  }

  statusEl.textContent = `已收到 ${items.length} 条提交。`;

  const fragment = document.createDocumentFragment();
  items.forEach((item) => {
    const card = document.createElement("div");
    card.className = "teacher-card";
    const groupName = escapeHtml(item.group_name || "未命名小组");
    const createdAt = escapeHtml(formatDate(item.created_at));
    const studentPort = window.__studentPort || 8001;
    const viewerUrl = `${window.location.protocol}//${window.location.hostname}:${studentPort}${item.viewer_path}`;

    card.innerHTML = `
      <div class="teacher-card-main">
        <div>
          <p class="teacher-card-title">${groupName}</p>
          <p class="teacher-card-meta">${createdAt || ""}</p>
        </div>
        <div class="teacher-card-actions">
          <a class="primary-btn teacher-open" href="${viewerUrl}" target="_blank" rel="noopener">打开作品</a>
          <button class="ghost-btn teacher-copy" type="button" data-url="${viewerUrl}">复制链接</button>
        </div>
      </div>
    `;

    fragment.appendChild(card);
  });

  listEl.appendChild(fragment);
}

async function loadSubmissions() {
  refreshButton.disabled = true;
  statusEl.textContent = "正在加载提交记录…";

  try {
    const response = await fetch("/api/submissions");
    if (!response.ok) throw new Error("加载失败");
    const data = await response.json();
    window.__studentPort = data.student_port;
    renderList(Array.isArray(data.items) ? data.items : []);
  } catch (error) {
    statusEl.textContent = "加载失败：请确认教师端服务是否在运行。";
  } finally {
    refreshButton.disabled = false;
  }
}

listEl.addEventListener("click", async (event) => {
  const button = event.target.closest(".teacher-copy");
  if (!button) return;
  const url = button.getAttribute("data-url");
  try {
    await navigator.clipboard.writeText(url);
    button.textContent = "已复制";
    setTimeout(() => (button.textContent = "复制链接"), 1200);
  } catch (error) {
    button.textContent = "复制失败";
    setTimeout(() => (button.textContent = "复制链接"), 1200);
  }
});

refreshButton.addEventListener("click", loadSubmissions);

loadSubmissions();
setInterval(loadSubmissions, 5000);
