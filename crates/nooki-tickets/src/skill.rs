use std::path::Path;

use nooki_core::fsutil::write_atomic;

use crate::models::Ticket;

/// Renders the canonical `nooki-tickets` Agent Skill (`SKILL.md`) for Antigravity, Claude Code,
/// Codex, and any agent supporting the open `SKILL.md` convention.
pub fn render_ticket_skill_markdown(locale: &str) -> String {
    if locale == "fr" {
        return r#"---
name: nooki-tickets
description: >-
  Implémente des tickets depuis le tableau Kanban Jira-like de Nooki via le serveur MCP `nooki`.
  À utiliser dès que l'utilisateur mentionne un ticket (ex: KEY-001), le Kanban, le backlog,
  un sprint, ou demande d'implémenter, prendre en charge, commenter ou clôturer un ticket Nooki.
---

# Nooki Tickets — Workflow d'implémentation pour agents IA

Utilise le serveur MCP **`nooki`** (`get_ticket_board`, `get_ticket`, `claim_ticket`, `update_ticket`, `move_ticket`, `add_ticket_comment`, `complete_ticket`, `create_ticket`). Ne modifie **jamais** `.nooki/board.json` à la main.

## 1. Résoudre le dépôt cible (`repo_path`)
- Si le workspace actif est le dépôt cible, `repo_path` est optionnel.
- Sinon, appelle `list_nooki_projects` et passe `repo_path` (chemin absolu ou nom du projet Nooki) sur chaque appel MCP.

## 2. Découvrir et charger le ticket
1. Pour choisir un ticket prêt à implémenter : `get_ticket_board({ only_ready: true })`.
2. Pour lire un ticket donné avec son contexte code : `get_ticket({ ticket_id: "KEY-001", include_repo_context: true })`.
   - Vérifie `blockers`, `is_blocked`, `agent_lock`, `acceptanceCriteria`, `linkedFiles` et le RepoMap AST retourné.

## 3. Verrouiller avant de coder (`claim_ticket`)
- Appelle `claim_ticket({ ticket_id, agent_name: "<ton-nom>", branch: "<branche-git>" })`.
- **Respect strict des verrous** : si le ticket est déjà verrouillé par un autre agent ou bloqué, n'utilise jamais `force: true` sans accord explicite de l'utilisateur.
- Le ticket passe automatiquement dans la première colonne `In Progress`.

## 4. Implémenter et suivre la progression
- Applique les changements minimaux nécessaires pour satisfaire tous les critères d'acceptation.
- Coche chaque critère validé via `update_ticket({ ticket_id, toggle_criterion_index: i })`.
- Si tu découvres un bug ou un suivi hors périmètre, crée un ticket séparé via `create_ticket` plutôt que d'élargir le scope.
- Si une spécification est ambiguë ou bloquée, poste une question claire avec `add_ticket_comment` au lieu de deviner.

## 5. Vérifier avant de conclure
- Lance les tests, le lint et le build du projet.
- Vérifie les pages DocNook potentiellement impactées (`find_impacted_docs`) et valide toute doc modifiée (`validate_doc_page`).

## 6. Clôturer proprement (`complete_ticket`)
- Appelle `complete_ticket({ ticket_id, agent_name, summary, files_changed, commits, tests_run, check_all_criteria: true, target_status: "in_review" })`.
- Passe par défaut en **`in_review`** (ne passe en `done` que si l'utilisateur l'a explicitement demandé).
- Le verrou agent est libéré automatiquement et les pages DocNook impactées sont signalées dans la réponse.
"#
        .to_string();
    }

    r#"---
name: nooki-tickets
description: >-
  Implements tickets from Nooki's Jira-like Kanban board via the `nooki` MCP server.
  Use whenever the user references a ticket ID (e.g. KEY-001), the Kanban board, backlog,
  sprint, or asks to claim, implement, comment on, move, or complete a Nooki ticket.
---

# Nooki Tickets — Agent Implementation Workflow

Use the **`nooki`** MCP server (`get_ticket_board`, `get_ticket`, `claim_ticket`, `update_ticket`, `move_ticket`, `add_ticket_comment`, `complete_ticket`, `create_ticket`). **Never** hand-edit `.nooki/board.json`.

## 1. Resolve the Target Repository (`repo_path`)
- When the target repository is the active workspace, `repo_path` is optional.
- Otherwise call `list_nooki_projects` and pass `repo_path` (absolute path or registered Nooki project name) on every call.

## 2. Discover & Load Full Context
1. To find unblocked, unlocked tickets ready to work on: `get_ticket_board({ only_ready: true })`.
2. To inspect a specific ticket with focused code context: `get_ticket({ ticket_id: "KEY-001", include_repo_context: true })`.
   - Review `blockers`, `is_blocked`, `agent_lock`, `acceptanceCriteria`, `linkedFiles`, and the AST RepoMap returned alongside the ticket.

## 3. Claim Before Coding (`claim_ticket`)
- Call `claim_ticket({ ticket_id, agent_name: "<your-agent-name>", branch: "<git-branch>" })`.
- **Lock safety**: never pass `force: true` to steal another agent's lock or bypass open blockers unless the user explicitly approves.
- Claiming automatically moves the ticket into the first `in_progress` column.

## 4. Implement & Track Progress
- Make the minimal, clean changes required to satisfy every acceptance criterion.
- Check off criteria as you satisfy them with `update_ticket({ ticket_id, toggle_criterion_index: i })`.
- If you spot an unrelated bug or follow-up item, log it with `create_ticket` instead of expanding scope.
- If blocked or specs are ambiguous, post a clear question via `add_ticket_comment` rather than guessing.

## 5. Verify Quality & Documentation Drift
- Run the repository's tests, linter, and build.
- Check `find_impacted_docs` for modified files and validate any updated docs with `validate_doc_page`.

## 6. Complete Cleanly (`complete_ticket`)
- Call `complete_ticket({ ticket_id, agent_name, summary, files_changed, commits, tests_run, check_all_criteria: true, target_status: "in_review" })`.
- Default to **`in_review`** — only pass `target_status: "done"` when the user explicitly requests closing directly to Done.
- `complete_ticket` automatically releases `agent_lock`, appends an `implementation_report`, updates `linkedFiles`/`linkedCommits`, and returns any impacted DocNook pages.
"#
    .to_string()
}

/// Renders the Cursor `.mdc` rule variant for `.cursor/rules/nooki-tickets.mdc`.
pub fn render_cursor_rule_mdc() -> String {
    let body = render_ticket_skill_markdown("en");
    let stripped = if let Some(rest) = body.strip_prefix("---\n") {
        rest.split_once("\n---\n")
            .map(|(_, b)| b.trim_start())
            .unwrap_or(&body)
    } else {
        &body
    };
    format!(
        "---\ndescription: Implement and manage Nooki Kanban tickets via the nooki MCP server\nglobs:\nalwaysApply: false\n---\n\n{stripped}\n"
    )
}

/// Installs the `nooki-tickets` skill or rule file into the target repository.
/// Supported targets: `"agents"` (`.agents/skills/`), `"claude"` (`.claude/skills/`), `"cursor"` (`.cursor/rules/`).
pub fn install_skill_in_repo(repo_root: &Path, target: &str) -> Result<String, String> {
    let (rel_path, content) = match target.trim().to_ascii_lowercase().as_str() {
        "agents" | "antigravity" | "codex" | "universal" => (
            ".agents/skills/nooki-tickets/SKILL.md",
            render_ticket_skill_markdown("en"),
        ),
        "claude" | "claude_code" => (
            ".claude/skills/nooki-tickets/SKILL.md",
            render_ticket_skill_markdown("en"),
        ),
        "cursor" => (".cursor/rules/nooki-tickets.mdc", render_cursor_rule_mdc()),
        other => {
            return Err(format!(
                "Cible de skill non supportée: `{other}` (attendu: agents, claude, cursor)"
            ))
        }
    };

    let abs = repo_root.join(rel_path);
    write_atomic(&abs, content.as_bytes(), None)?;
    Ok(rel_path.to_string())
}

/// Builds a ready-to-paste implementation prompt for a specific ticket and agent.
pub fn render_ticket_implementation_prompt(
    project_name: &str,
    repo_path: &str,
    ticket: &Ticket,
    target_agent: &str,
    locale: &str,
) -> String {
    let normalized_agent = target_agent.trim().to_ascii_lowercase();
    let agent_label = match normalized_agent.as_str() {
        "claude" => "claude-code",
        "cursor" => "cursor",
        "codex" => "codex",
        "antigravity" => "antigravity",
        other if !other.is_empty() => other,
        _ => "agent",
    };

    let criteria_lines: String = if ticket.acceptance_criteria.is_empty() {
        if locale == "fr" {
            "- (Aucun critère explicite — vérifie la description du ticket)".to_string()
        } else {
            "- (No explicit criteria — follow the ticket description)".to_string()
        }
    } else {
        ticket
            .acceptance_criteria
            .iter()
            .map(|c| format!("- [{}] {}", if c.done { "x" } else { " " }, c.text))
            .collect::<Vec<_>>()
            .join("\n")
    };

    let files_hint = if ticket.linked_files.is_empty() {
        String::new()
    } else if locale == "fr" {
        format!("\nFichiers liés : {}\n", ticket.linked_files.join(", "))
    } else {
        format!("\nLinked files: {}\n", ticket.linked_files.join(", "))
    };

    if locale == "fr" {
        return format!(
            "Implémente le ticket Nooki **{id}** ({title}) dans le projet **{project_name}** (`{repo_path}`).\n\n\
            Utilise le serveur MCP `nooki` en suivant le workflow `nooki-tickets` :\n\
            1. Appelle `get_ticket` avec `repo_path: \"{repo_path}\"`, `ticket_id: \"{id}\"`, `include_repo_context: true`.\n\
            2. Appelle `claim_ticket` avec `agent_name: \"{agent_label}\"` (respecte tout verrou ou bloqueur actif).\n\
            3. Implémente la solution et coche les critères via `update_ticket` (`toggle_criterion_index`).\n\
            4. Lance les tests/lint/build du projet et vérifie la doc (`find_impacted_docs`).\n\
            5. Clôture avec `complete_ticket` vers `target_status: \"in_review\"` avec un résumé clair, `files_changed`, `commits` et `tests_run`.\n\
            {files_hint}\n\
            ### Critères d'acceptation\n{criteria_lines}\n",
            id = ticket.id,
            title = ticket.title,
        );
    }

    format!(
        "Implement Nooki ticket **{id}** ({title}) in project **{project_name}** (`{repo_path}`).\n\n\
        Use the `nooki` MCP server following the `nooki-tickets` skill workflow:\n\
        1. Call `get_ticket` with `repo_path: \"{repo_path}\"`, `ticket_id: \"{id}\"`, `include_repo_context: true`.\n\
        2. Call `claim_ticket` with `agent_name: \"{agent_label}\"` (respect any active lock or open blocker).\n\
        3. Implement the changes and check off criteria via `update_ticket` (`toggle_criterion_index`).\n\
        4. Run the project's tests/lint/build and check doc drift (`find_impacted_docs`).\n\
        5. Finish with `complete_ticket` targeting `target_status: \"in_review\"` with a concise summary, `files_changed`, `commits`, and `tests_run`.\n\
        {files_hint}\n\
        ### Acceptance Criteria\n{criteria_lines}\n",
        id = ticket.id,
        title = ticket.title,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AcceptanceCriterion, TicketPriority, TicketType};
    use tempfile::TempDir;

    #[test]
    fn installs_skill_for_agents_claude_and_cursor() {
        let dir = TempDir::new().unwrap();
        let p1 = install_skill_in_repo(dir.path(), "agents").unwrap();
        let p2 = install_skill_in_repo(dir.path(), "claude").unwrap();
        let p3 = install_skill_in_repo(dir.path(), "cursor").unwrap();

        assert_eq!(p1, ".agents/skills/nooki-tickets/SKILL.md");
        assert_eq!(p2, ".claude/skills/nooki-tickets/SKILL.md");
        assert_eq!(p3, ".cursor/rules/nooki-tickets.mdc");
        assert!(dir.path().join(&p1).is_file());
        assert!(dir.path().join(&p2).is_file());
        assert!(dir.path().join(&p3).is_file());
        assert!(install_skill_in_repo(dir.path(), "unknown").is_err());
    }

    #[test]
    fn renders_prompt_with_ticket_context() {
        let t = Ticket {
            id: "NK-007".to_string(),
            number: 7,
            title: "Add Kanban view".to_string(),
            ticket_type: TicketType::Story,
            status: "todo".to_string(),
            priority: TicketPriority::High,
            order: 1000,
            labels: vec![],
            assignee: None,
            reporter: "human".to_string(),
            epic_id: None,
            sprint_id: None,
            story_points: Some(3),
            due_date: None,
            branch: None,
            linked_files: vec!["src/App.tsx".to_string()],
            linked_commits: vec![],
            blocked_by: vec![],
            agent_lock: None,
            description: String::new(),
            acceptance_criteria: vec![AcceptanceCriterion {
                text: "Columns render".to_string(),
                done: false,
            }],
            comments: vec![],
            created_at: "2026-12-28T00:00:00Z".to_string(),
            updated_at: "2026-12-28T00:00:00Z".to_string(),
            file_path: "tickets/NK-007.md".to_string(),
        };
        let prompt = render_ticket_implementation_prompt("Nooki", "/repo", &t, "claude", "fr");
        assert!(prompt.contains("NK-007"));
        assert!(prompt.contains("claim_ticket"));
        assert!(prompt.contains("claude-code"));
        assert!(prompt.contains("Columns render"));
        assert!(prompt.contains("src/App.tsx"));
    }
}
