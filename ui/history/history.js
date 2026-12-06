// 改訂履歴の目次・検索・折りたたみ。外部ライブラリーを使わず、オフラインでも動く。
document.addEventListener("DOMContentLoaded", () => {
    const main = document.querySelector("main");
    const toc = document.querySelector("nav.toc");
    const tools = document.querySelector(".history-tools");
    const search = document.querySelector("#history-search");
    const status = document.querySelector(".history-status");
    const noResult = document.querySelector(".no-result");
    const sections = [...main.querySelectorAll(":scope > section[id]")];
    const releases = sections.filter((section) => section.classList.contains("release"));
    // 更新履歴以外の項目 (アプリの紹介・開発者一覧) は、件数の表示で名前を挙げる。
    const others = sections.filter((section) => !releases.includes(section));
    const otherLabel = (section) => section.dataset.statusLabel || section.querySelector("h2").textContent.trim();
    const links = new Map();
    const groups = new Map();
    const searchIndex = new Map();
    let savedOpenState = null;

    for (const section of sections) {
        const heading = section.querySelector("h2");
        const version = section.querySelector(".release-version")?.textContent;
        const title = section.querySelector(".release-title")?.textContent || heading.textContent;
        const date = section.dataset.tocGroup || section.querySelector("time, .release-date")?.textContent || "関連情報";
        let group = groups.get(date);
        if (!group) {
            group = document.createElement("li");
            group.className = "toc-date";
            const label = document.createElement("span");
            label.textContent = date;
            group.append(label, document.createElement("ul"));
            toc.querySelector("ul").append(group);
            groups.set(date, group);
        }

        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = `#${section.id}`;
        if (version) {
            const number = document.createElement("span");
            number.className = "toc-version";
            number.textContent = version;
            link.append(number);
        }
        const description = document.createElement("span");
        description.className = "toc-title";
        description.textContent = title;
        link.append(description);
        item.append(link);
        group.querySelector("ul").append(item);
        links.set(section, item);

        const prefix = heading.textContent.toLowerCase();
        const entries = [...section.querySelectorAll(".entry")].map((entry) => ({
            element: entry,
            text: `${prefix} ${entry.textContent.toLowerCase()}`,
        }));
        searchIndex.set(section, { entries, text: section.textContent.toLowerCase() });

        link.addEventListener("click", () => {
            // 絞り込み中でも、目次のリンクから詳細を開ける。
            section.querySelector("details")?.setAttribute("open", "");
        });
    }

    toc.hidden = false;
    tools.hidden = false;

    // 「Oekaki Logic Lab について」は、閉じたら次に開いたときも閉じておく (開いたら開いておく)。
    // 記憶するのは見出しのクリック (キーボードでの開閉を含む) だけで、検索・目次・印刷で一時的に開いた分は記憶しない
    const ABOUT_OPEN_KEY = "oekaki-logic-lab-history-about-open";
    const about = document.querySelector("#about details");
    if (about) {
        try {
            if (localStorage.getItem(ABOUT_OPEN_KEY) === "false") about.open = false;
        } catch {
            // 記憶を読めないときは、最初から開いておく
        }
        let toggledByUser = false;
        about.querySelector("summary").addEventListener("click", () => {
            toggledByUser = true;
        });
        about.addEventListener("toggle", () => {
            if (!toggledByUser) return;
            toggledByUser = false;
            // 検索中に開閉したときは、検索をやめたときに戻す状態も合わせる
            if (savedOpenState?.has(about)) savedOpenState.set(about, about.open);
            try {
                localStorage.setItem(ABOUT_OPEN_KEY, String(about.open));
            } catch {
                // 記憶できなくても、開閉はそのまま使える
            }
        });
    }

    function filterHistory() {
        const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const searching = words.length > 0;
        if (searching && !savedOpenState) {
            savedOpenState = new Map(sections.flatMap((section) => {
                const details = section.querySelector("details");
                return details ? [[details, details.open]] : [];
            }));
        }

        let visibleReleases = 0;
        let visibleSections = 0;
        for (const section of sections) {
            const index = searchIndex.get(section);
            let visibleEntries = 0;
            for (const entry of index.entries) {
                entry.element.hidden = !words.every((word) => entry.text.includes(word));
                if (!entry.element.hidden) visibleEntries++;
            }
            const matches = index.entries.length > 0
                ? visibleEntries > 0
                : words.every((word) => index.text.includes(word));
            section.hidden = !matches;
            links.get(section).hidden = !matches;
            if (matches) {
                visibleSections++;
                if (section.classList.contains("release")) visibleReleases++;
                if (searching) section.querySelector("details")?.setAttribute("open", "");
            }
        }

        if (!searching && savedOpenState) {
            for (const [details, open] of savedOpenState) details.open = open;
            savedOpenState = null;
        }
        for (const group of groups.values()) {
            group.hidden = [...group.querySelector("ul").children].every((item) => item.hidden);
        }
        noResult.hidden = visibleSections > 0;
        const related = others.filter((section) => !section.hidden).map((section) => `・${otherLabel(section)}`).join("");
        status.textContent = searching
            ? `${visibleReleases} 件の更新履歴${related}が見つかりました`
            : `${releases.length} 件の更新履歴${others.map((section) => `・${otherLabel(section)}`).join("")}`;
    }

    search.addEventListener("input", filterHistory);
    filterHistory();

    for (const button of tools.querySelectorAll("[data-expand]")) {
        button.addEventListener("click", () => {
            for (const section of releases) {
                if (!section.hidden) section.querySelector("details").open = button.dataset.expand === "true";
            }
        });
    }

    function revealHash() {
        const section = sections.find((item) => `#${item.id}` === location.hash);
        if (!section) return;
        if (section.hidden) {
            search.value = "";
            filterHistory();
        }
        section.querySelector("details")?.setAttribute("open", "");
        requestAnimationFrame(() => section.scrollIntoView({ block: "start" }));
    }

    window.addEventListener("hashchange", revealHash);
    revealHash();

    document.addEventListener("keydown", (event) => {
        if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey
            && !event.target.closest("input, textarea, select, [contenteditable]")) {
            event.preventDefault();
            search.focus();
        }
    });

    // 印刷時は表示中の詳細を開き、印刷後に元の状態へ戻す。
    let printOpenState;
    window.addEventListener("beforeprint", () => {
        printOpenState = new Map(sections.flatMap((section) => {
            const details = section.querySelector("details");
            return details ? [[details, details.open]] : [];
        }));
        for (const details of printOpenState.keys()) details.open = true;
    });
    window.addEventListener("afterprint", () => {
        if (!printOpenState) return;
        for (const [details, open] of printOpenState) details.open = open;
        printOpenState = null;
    });
});
