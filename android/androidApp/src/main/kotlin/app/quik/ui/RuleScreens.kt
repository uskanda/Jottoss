package app.quik.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import app.quik.container
import app.quik.shared.db.toEntity
import app.quik.shared.db.toModel
import app.quik.shared.model.Condition
import app.quik.shared.model.ContentKind
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.Rule
import app.quik.shared.model.SendMode
import app.quik.shared.routing.RuleError
import app.quik.shared.routing.RuleValidator
import kotlinx.coroutines.launch
import java.util.UUID

private enum class ConditionType(
    val label: String,
) {
    KIND("メモの種類"),
    ENTRY("記録の入り口"),
    SOURCE("共有元のアプリ"),
    KEYWORD("キーワード"),
    REGEX("正規表現"),
    DOMAIN("URLのドメイン"),
    FUZZY("自然文の条件"),
}

private fun ContentKind.label() =
    when (this) {
        ContentKind.TEXT -> "テキスト"
        ContentKind.URL -> "URL"
        ContentKind.IMAGE -> "画像"
        ContentKind.PDF -> "PDF"
        ContentKind.VIDEO -> "動画"
    }

private fun EntryPoint.label() =
    when (this) {
        EntryPoint.SHARE -> "共有画面"
        EntryPoint.WIDGET -> "ウィジェット"
        EntryPoint.TILE -> "タイル"
        EntryPoint.APP -> "アプリ本体"
        EntryPoint.WEB -> "Web"
    }

private fun Condition.describe(): String =
    when (this) {
        is Condition.KindIs -> "種類が${kind.label()}"
        is Condition.EntryPointIs -> "入り口が${entryPoint.label()}"
        is Condition.SourceAppIs -> "共有元が$packageName"
        is Condition.KeywordContains -> "「$keyword」を含む"
        is Condition.RegexMatches -> "正規表現 $pattern に一致"
        is Condition.UrlDomainIs -> "URLのドメインが$domain"
        is Condition.Fuzzy -> "自然文「$text」"
    }

/** One editable condition row. */
private class ConditionRow(
    type: ConditionType,
    text: String = "",
    kind: ContentKind = ContentKind.IMAGE,
    entry: EntryPoint = EntryPoint.SHARE,
) {
    var type by mutableStateOf(type)
    var text by mutableStateOf(text)
    var kind by mutableStateOf(kind)
    var entry by mutableStateOf(entry)

    fun toCondition(): Condition =
        when (type) {
            ConditionType.KIND -> Condition.KindIs(kind)
            ConditionType.ENTRY -> Condition.EntryPointIs(entry)
            ConditionType.SOURCE -> Condition.SourceAppIs(text.trim())
            ConditionType.KEYWORD -> Condition.KeywordContains(text.trim())
            ConditionType.REGEX -> Condition.RegexMatches(text)
            ConditionType.DOMAIN -> Condition.UrlDomainIs(text.trim())
            ConditionType.FUZZY -> Condition.Fuzzy(text.trim())
        }

    companion object {
        fun from(c: Condition): ConditionRow =
            when (c) {
                is Condition.KindIs -> ConditionRow(ConditionType.KIND, kind = c.kind)
                is Condition.EntryPointIs -> ConditionRow(ConditionType.ENTRY, entry = c.entryPoint)
                is Condition.SourceAppIs -> ConditionRow(ConditionType.SOURCE, c.packageName)
                is Condition.KeywordContains -> ConditionRow(ConditionType.KEYWORD, c.keyword)
                is Condition.RegexMatches -> ConditionRow(ConditionType.REGEX, c.pattern)
                is Condition.UrlDomainIs -> ConditionRow(ConditionType.DOMAIN, c.domain)
                is Condition.Fuzzy -> ConditionRow(ConditionType.FUZZY, c.text)
            }
    }
}

/** A button that opens a menu of choices. */
@Composable
private fun <T> Picker(
    label: String,
    current: String,
    options: List<T>,
    optionLabel: (T) -> String,
    onPick: (T) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(onClick = { open = true }) { Text("$label: $current") }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { option ->
                DropdownMenuItem(text = { Text(optionLabel(option)) }, onClick = {
                    onPick(option)
                    open = false
                })
            }
        }
    }
}

@Composable
fun RulesScreen(
    nav: Navigator,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val container = context.container
    val scope = rememberCoroutineScope()
    val rules by container.db
        .ruleDao()
        .observeAll()
        .collectAsState(initial = emptyList())
    val destinations by container.destinations.observeAll().collectAsState(initial = emptyList())
    SubScreen("ルール", nav::back, modifier, actions = {
        TextButton(onClick = { nav.go(Screen.RuleEdit(null)) }) { Text("追加") }
    }) {
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            if (rules.isEmpty()) Text("ルールはまだありません。「追加」から作ります。", color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text("上にあるルールから順に評価します。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val models = rules.map { it.toModel() }
            models.forEachIndexed { index, rule ->
                Card(onClick = { nav.go(Screen.RuleEdit(rule.id)) }) {
                    Text(rule.name, style = MaterialTheme.typography.bodyMedium)
                    val dest = destinations.find { it.id == rule.destinationId }?.name ?: "（転送先なし）"
                    Text(
                        rule.conditions.joinToString("、") { it.describe() } + " → $dest",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                        StatusChip(if (rule.enabled) "有効" else "無効")
                        StatusChip(if (rule.sendMode == SendMode.AUTO) "自動で送る" else "確認してから送る")
                        if (rule.continueEvaluation) StatusChip("次も評価")
                        if (rule.usesLlm) StatusChip("LLMで判定")
                    }
                    rule.invalidReason?.let { ErrorBanner("このルールは評価されません: $it") }
                    Row {
                        TextButton(enabled = index > 0, onClick = { scope.launch { swap(container, models[index], models[index - 1]) } }) {
                            Text("上へ")
                        }
                        TextButton(enabled = index < models.lastIndex, onClick = {
                            scope.launch { swap(container, models[index], models[index + 1]) }
                        }) { Text("下へ") }
                    }
                }
            }
        }
    }
}

private suspend fun swap(
    container: app.quik.AppContainer,
    a: Rule,
    b: Rule,
) {
    container.db.ruleDao().upsert(a.copy(priority = b.priority).toEntity())
    container.db.ruleDao().upsert(b.copy(priority = a.priority).toEntity())
}

@Composable
fun RuleEditScreen(
    id: String?,
    nav: Navigator,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val container = context.container
    val scope = rememberCoroutineScope()
    val destinations by container.destinations.observeAll().collectAsState(initial = emptyList())
    var name by remember { mutableStateOf("") }
    var enabled by remember { mutableStateOf(true) }
    var destinationId by remember { mutableStateOf<String?>(null) }
    var sendMode by remember { mutableStateOf(SendMode.AUTO) }
    var continueEvaluation by remember { mutableStateOf(false) }
    var priority by remember { mutableStateOf<Int?>(null) }
    val conditions = remember { mutableStateListOf(ConditionRow(ConditionType.KEYWORD)) }
    var errors by remember { mutableStateOf(emptyList<String>()) }

    LaunchedEffect(id) {
        if (id == null) return@LaunchedEffect
        val rule =
            container.db
                .ruleDao()
                .get(id)
                ?.toModel() ?: return@LaunchedEffect
        name = rule.name
        enabled = rule.enabled
        destinationId = rule.destinationId
        sendMode = rule.sendMode
        continueEvaluation = rule.continueEvaluation
        priority = rule.priority
        conditions.clear()
        conditions.addAll(rule.conditions.map(ConditionRow::from))
    }

    SubScreen(if (id == null) "ルールを追加" else "ルールを編集", nav::back, modifier) {
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            OutlinedTextField(name, { name = it }, label = { Text("名前") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("有効", modifier = Modifier.weight(1f))
                Switch(checked = enabled, onCheckedChange = { enabled = it })
            }

            Text("条件（すべて成り立つときに当たる）", style = MaterialTheme.typography.labelLarge)
            conditions.forEachIndexed { index, row ->
                Card(onClick = null) {
                    Picker("条件", row.type.label, ConditionType.entries, { it.label }) { row.type = it }
                    when (row.type) {
                        ConditionType.KIND -> Picker("種類", row.kind.label(), ContentKind.entries, { it.label() }) { row.kind = it }
                        ConditionType.ENTRY -> Picker("入り口", row.entry.label(), EntryPoint.entries, { it.label() }) { row.entry = it }
                        else ->
                            OutlinedTextField(
                                row.text,
                                { row.text = it },
                                label = {
                                    Text(
                                        when (row.type) {
                                            ConditionType.SOURCE -> "パッケージ名（例: com.android.chrome）"
                                            ConditionType.KEYWORD -> "キーワード"
                                            ConditionType.REGEX -> "正規表現"
                                            ConditionType.FUZZY -> "条件の文（例: 読みたい本や記事の話題）"
                                            else -> "ドメイン（例: example.com）"
                                        },
                                    )
                                },
                                supportingText =
                                    if (row.type == ConditionType.FUZZY) {
                                        { Text("当てはまるかをLLMが判定します。${Condition.Fuzzy.MAX_LENGTH}文字までです。") }
                                    } else {
                                        null
                                    },
                                singleLine = row.type != ConditionType.FUZZY,
                                modifier = Modifier.fillMaxWidth(),
                            )
                    }
                    if (conditions.size > 1) TextButton(onClick = { conditions.removeAt(index) }) { Text("この条件を削除") }
                }
            }
            TextButton(onClick = { conditions += ConditionRow(ConditionType.KEYWORD) }) { Text("条件を追加") }

            Text("転送先", style = MaterialTheme.typography.labelLarge)
            if (destinations.isEmpty()) {
                Text("転送先がありません。先にメニューの「転送先」から追加してください。", color = MaterialTheme.colorScheme.onSurfaceVariant)
            } else {
                Picker(
                    "転送先",
                    destinations.find { it.id == destinationId }?.name ?: "選ぶ",
                    destinations,
                    { it.name },
                ) { destinationId = it.id }
            }

            Text("送信方法", style = MaterialTheme.typography.labelLarge)
            SendMode.entries.forEach { mode ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier =
                        Modifier.fillMaxWidth().selectable(selected = sendMode == mode, role = Role.RadioButton, onClick = {
                            sendMode = mode
                        }),
                ) {
                    RadioButton(selected = sendMode == mode, onClick = null)
                    Text(if (mode == SendMode.AUTO) "自動で送る" else "確認してから送る")
                }
            }
            if (conditions.any { it.type == ConditionType.FUZZY }) {
                Text(
                    "自然文の条件を含むルールは、LLMの判定で当たります。送信方法が自動でも、確認待ちにして、承認してから送ります。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("当たった後も次のルールを評価する", modifier = Modifier.weight(1f))
                Switch(checked = continueEvaluation, onCheckedChange = { continueEvaluation = it })
            }

            errors.forEach { ErrorBanner(it) }
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                Button(onClick = {
                    scope.launch {
                        val nextPriority =
                            priority ?: (
                                (
                                    container.db
                                        .ruleDao()
                                        .all()
                                        .maxOfOrNull { it.priority } ?: 0
                                ) + 1
                            )
                        val rule =
                            Rule(
                                id = id ?: UUID.randomUUID().toString(),
                                name = name.trim(),
                                enabled = enabled,
                                priority = nextPriority,
                                conditions = conditions.map { it.toCondition() },
                                destinationId = destinationId ?: "",
                                sendMode = sendMode,
                                continueEvaluation = continueEvaluation,
                            )
                        val found = RuleValidator.validate(rule).map { it.message() }.toMutableList()
                        if (destinationId == null) found += "転送先を選んでください。"
                        errors = found
                        if (found.isEmpty()) {
                            container.db.ruleDao().upsert(rule.toEntity())
                            nav.back()
                        }
                    }
                }) { Text("保存") }
                if (id != null) {
                    TextButton(onClick = {
                        scope.launch {
                            container.db.ruleDao().delete(id)
                            nav.back()
                        }
                    }) { Text("このルールを削除", color = MaterialTheme.colorScheme.error) }
                }
            }
        }
    }
}

private fun RuleError.message(): String =
    when (this) {
        RuleError.BlankName -> "名前を入力してください。"
        RuleError.NoConditions -> "条件を1つ以上入れてください。"
        RuleError.BlankValue -> "条件の値を入力してください。"
        RuleError.FuzzyTooLong -> "自然文の条件は${Condition.Fuzzy.MAX_LENGTH}文字以下にしてください。"
        is RuleError.InvalidRegex -> "正規表現に誤りがあります: $pattern"
    }
