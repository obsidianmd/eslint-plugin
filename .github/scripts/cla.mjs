// Checks that every commit author of a pull request has signed the CLA, and
// records a signature when an author comments the signing sentence.
//
// cla.yml runs this file only on workflow_run and issue_comment events, which
// always use the default branch's code and its cla.json. A pull request
// therefore cannot change what decides its own CLA status.
import { readFile } from "node:fs/promises";

const SIGN_SENTENCE = "I have read the CLA Document and I hereby sign the CLA";
const RECHECK = "recheck";
const CLA_DOCUMENT = "https://github.com/obsidianmd/obsidian-releases/blob/master/cla.md";
const SIGNATURES_PATH = "cla.json";
const STATUS_CONTEXT = "CLA";
const COMMENT_MARKER = "<!-- cla-check -->";
const PAGE_SIZE = 100;
const SAVE_ATTEMPTS = 3;

const env = process.env;
const apiUrl = env.GITHUB_API_URL ?? "https://api.github.com";
const runUrl = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
const allowlist = (env.CLA_ALLOWLIST ?? "")
    .split(",")
    .map((pattern) => pattern.trim())
    .filter(Boolean)
    .map((pattern) => new RegExp(`^${pattern.split("*").map(escapeRegExp).join(".*")}$`, "i"));

async function github(method, path, body) {
    // eslint-disable-next-line no-restricted-globals -- runs in GitHub Actions on Node.js, not in Obsidian.
    const response = await fetch(`${apiUrl}/repos/${env.GITHUB_REPOSITORY}${path}`, {
        method,
        headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${env.GITHUB_TOKEN}`,
            "X-GitHub-Api-Version": "2022-11-28",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
        const error = new Error(`${method} ${path} failed: ${response.status} ${await response.text()}`);
        error.status = response.status;
        throw error;
    }
    return response.status === 204 ? undefined : response.json();
}

async function paginate(path) {
    const separator = path.includes("?") ? "&" : "?";
    const items = [];
    for (let page = 1; ; page++) {
        const batch = await github("GET", `${path}${separator}per_page=${PAGE_SIZE}&page=${page}`);
        items.push(...batch);
        if (batch.length < PAGE_SIZE) {
            return items;
        }
    }
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalize(text) {
    return text.trim().replace(/\s+/g, " ").toLowerCase();
}

async function readSignatures(branch) {
    const file = await github("GET", `/contents/${SIGNATURES_PATH}?ref=${encodeURIComponent(branch)}`);
    const text = Buffer.from(file.content, "base64").toString("utf8");
    return { sha: file.sha, text, data: JSON.parse(text) };
}

// An author without a GitHub account linked to the commit email has no login
// and cannot sign until the email is linked or the commits are rewritten.
async function commitAuthors(pullNumber) {
    const authors = new Map();
    for (const { author, commit } of await paginate(`/pulls/${pullNumber}/commits`)) {
        if (author) {
            authors.set(`id:${author.id}`, { login: author.login, id: author.id });
        } else {
            authors.set(`email:${commit.author.email}`, { name: commit.author.name, email: commit.author.email });
        }
    }
    return [...authors.values()];
}

async function check(pull, defaultBranch) {
    const { data } = await readSignatures(defaultBranch);
    const signedIds = new Set(data.signedContributors.map((contributor) => contributor.id));
    const authors = await commitAuthors(pull.number);
    const unsigned = authors.filter(
        (author) => author.login && !signedIds.has(author.id) && !allowlist.some((pattern) => pattern.test(author.login)),
    );
    const unlinked = authors.filter((author) => !author.login);
    const passed = unsigned.length === 0 && unlinked.length === 0;

    const missing = [...unsigned.map((author) => author.login), ...unlinked.map((author) => author.name)];
    const description = passed ? "All commit authors have signed the CLA" : `Not signed yet: ${missing.join(", ")}`;
    await github("POST", `/statuses/${pull.head.sha}`, {
        state: passed ? "success" : "failure",
        context: STATUS_CONTEXT,
        description: description.length > 140 ? `${description.slice(0, 139)}…` : description,
        target_url: runUrl,
    });
    await updateComment(pull.number, passed, unsigned, unlinked);
    console.log(`#${pull.number} at ${pull.head.sha}: ${description}`);
}

async function updateComment(pullNumber, passed, unsigned, unlinked) {
    const comments = await paginate(`/issues/${pullNumber}/comments`);
    const existing = comments.find((comment) => comment.user?.type === "Bot" && comment.body?.includes(COMMENT_MARKER));
    if (passed && !existing) {
        return;
    }

    const lines = [COMMENT_MARKER];
    if (passed) {
        lines.push(`All commit authors have signed the [Contributor License Agreement](${CLA_DOCUMENT}). Thank you!`);
    } else {
        lines.push(
            `Thank you for your pull request. Before it can be merged, every commit author has to sign the [Contributor License Agreement](${CLA_DOCUMENT}). To sign, read it and post this comment on the pull request:`,
            "",
            "```",
            SIGN_SENTENCE,
            "```",
            "",
        );
        if (unsigned.length > 0) {
            lines.push(`Not signed yet: ${unsigned.map((author) => `@${author.login}`).join(", ")}`, "");
        }
        if (unlinked.length > 0) {
            lines.push(
                `These commit emails are not linked to a GitHub account, so their authors cannot sign: ${unlinked.map((author) => `\`${author.name} <${author.email}>\``).join(", ")}. Add the email to the author's [GitHub account](https://github.com/settings/emails), or commit with an email that is already linked, then comment \`${RECHECK}\`.`,
                "",
            );
        }
        lines.push(`Comment \`${RECHECK}\` to run the check again.`);
    }
    const body = lines.join("\n");

    if (!existing) {
        await github("POST", `/issues/${pullNumber}/comments`, { body });
    } else if (existing.body !== body) {
        await github("PATCH", `/issues/comments/${existing.id}`, { body });
    }
}

// Only a commit author of the pull request can sign through it; the
// signature is committed to cla.json on the default branch.
async function recordSignature(event, pull, defaultBranch) {
    const signer = event.comment.user;
    const authors = await commitAuthors(pull.number);
    if (!authors.some((author) => author.id === signer.id)) {
        console.log(`@${signer.login} is not a commit author of #${pull.number}; nothing recorded.`);
        return;
    }

    for (let attempt = 1; ; attempt++) {
        const { sha, text, data } = await readSignatures(defaultBranch);
        if (data.signedContributors.some((contributor) => contributor.id === signer.id)) {
            console.log(`@${signer.login} has already signed.`);
            return;
        }
        data.signedContributors.push({
            name: signer.login,
            id: signer.id,
            comment_id: event.comment.id,
            created_at: event.comment.created_at,
            repoId: event.repository.id,
            pullRequestNo: pull.number,
        });
        const content = JSON.stringify(data, null, 2) + (text.endsWith("\n") ? "\n" : "");
        try {
            await github("PUT", `/contents/${SIGNATURES_PATH}`, {
                message: `@${signer.login} has signed the CLA in ${env.GITHUB_REPOSITORY}#${pull.number}`,
                content: Buffer.from(content).toString("base64"),
                sha,
                branch: defaultBranch,
            });
            console.log(`Recorded the signature of @${signer.login}.`);
            return;
        } catch (error) {
            // Another signature landed between the read and the write.
            if ((error.status === 409 || error.status === 422) && attempt < SAVE_ATTEMPTS) {
                continue;
            }
            throw error;
        }
    }
}

const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, "utf8"));
const { default_branch: defaultBranch } = await github("GET", "");

if (env.GITHUB_EVENT_NAME === "workflow_run") {
    // A fork's workflow_run payload has no pull_requests, so match on the head commit.
    const headSha = event.workflow_run.head_sha;
    const pulls = (await paginate("/pulls?state=open")).filter((pull) => pull.head.sha === headSha);
    if (pulls.length === 0) {
        console.log(`No open pull request has head ${headSha}.`);
    }
    for (const pull of pulls) {
        await check(pull, defaultBranch);
    }
} else if (env.GITHUB_EVENT_NAME === "issue_comment" && event.issue.pull_request) {
    const comment = normalize(event.comment.body ?? "");
    const signing = comment === normalize(SIGN_SENTENCE);
    if (signing || comment === RECHECK) {
        const pull = await github("GET", `/pulls/${event.issue.number}`);
        if (signing) {
            await recordSignature(event, pull, defaultBranch);
        }
        await check(pull, defaultBranch);
    }
}
