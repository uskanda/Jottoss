package app.quik.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuAnchorType
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import app.quik.shared.task.RepeatForm
import app.quik.shared.task.RepeatKind
import app.quik.shared.task.RepeatUnit
import app.quik.shared.task.TaskDateField
import app.quik.shared.task.WEEKDAY_NAMES

private val LEADS = listOf(0, 1, 3, 7, 14, 30)

private fun leadLabel(days: Int) =
    when (days) {
        0 -> "その日から"
        1 -> "前の日から"
        else -> "${days}日前から"
    }

private fun RepeatUnit.label(kind: RepeatKind): String {
    val name =
        when (this) {
            RepeatUnit.DAY -> "日"
            RepeatUnit.WEEK -> "週間"
            RepeatUnit.MONTH -> "か月"
            RepeatUnit.YEAR -> "年"
        }
    return name + if (kind == RepeatKind.COMPLETION) "後" else "ごと"
}

/** How a task repeats. Only the fields that the chosen kind needs are shown, as in the PWA. */
@Composable
fun RepeatFields(
    form: RepeatForm,
    onChange: (RepeatForm) -> Unit,
) {
    val kind = form.kind
    val pair = Arrangement.spacedBy(Tokens.spacingSm)
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
        Choice("繰り返し", RepeatKind.entries, kind, { it.label }) { onChange(form.copy(kind = it)) }

        if (kind == RepeatKind.INTERVAL || kind == RepeatKind.COMPLETION) {
            Row(horizontalArrangement = pair) {
                OutlinedTextField(
                    form.interval,
                    { text -> onChange(form.copy(interval = text.filter { it in '0'..'9' }.take(3))) },
                    label = { Text("間隔") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.weight(1f),
                )
                Choice("単位", RepeatUnit.entries, form.unit, { it.label(kind) }, Modifier.weight(1f)) { onChange(form.copy(unit = it)) }
            }
        }

        if (kind == RepeatKind.WEEKLY || (kind == RepeatKind.INTERVAL && form.unit == RepeatUnit.WEEK)) {
            FlowRow(horizontalArrangement = pair) {
                WEEKDAY_NAMES.forEachIndexed { index, name ->
                    val day = index + 1
                    val selected = day in form.weekdays
                    FilterChip(
                        selected = selected,
                        onClick = { onChange(form.copy(weekdays = if (selected) form.weekdays - day else form.weekdays + day)) },
                        label = { Text(name) },
                        modifier = Modifier.semantics { contentDescription = "${name}曜" },
                    )
                }
            }
        }

        if (kind == RepeatKind.MONTHLY || kind == RepeatKind.YEARLY) {
            Row(horizontalArrangement = pair) {
                if (kind == RepeatKind.YEARLY) {
                    Choice("月", (1..12).toList(), form.month, { "${it}月" }, Modifier.weight(1f)) { onChange(form.copy(month = it)) }
                }
                Choice(
                    "日",
                    (1..31).toList(),
                    form.day,
                    { if (kind == RepeatKind.MONTHLY && it == 31) "末日" else "${it}日" },
                    Modifier.weight(1f),
                ) { onChange(form.copy(day = it)) }
            }
            if (kind == RepeatKind.MONTHLY && form.day in 29..30) Note("${form.day}日が無い月は、月末にします。")
        }

        if (kind == RepeatKind.INTERVAL) {
            DateField("基準日", form.anchor) { onChange(form.copy(anchor = it)) }
            Note("基準日から間隔を数えます。付けないと、最初の回の日付から数えます。")
        }

        if (kind != RepeatKind.NONE) {
            Row(horizontalArrangement = pair) {
                Choice(
                    "各回の日付",
                    TaskDateField.entries,
                    form.field,
                    { if (it == TaskDateField.HARD_DUE) "期限" else "目安" },
                    Modifier.weight(1f),
                ) { onChange(form.copy(field = it)) }
                // A number of days set elsewhere, such as with the CLI, stays among the choices.
                Choice("今やるに出す日", (LEADS + form.leadDays).distinct().sorted(), form.leadDays, ::leadLabel, Modifier.weight(1f)) {
                    onChange(form.copy(leadDays = it))
                }
            }
            DateField("終了日", form.until) { onChange(form.copy(until = it)) }
            Note("完了にすると、次の回ができます。期限も目安も付けないと、今日以降の最初の日を入れます。")
        }
    }
}

@Composable
private fun Note(text: String) = Text(text, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

/** A field that opens a list to choose one value from. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun <T> Choice(
    label: String,
    options: List<T>,
    selected: T,
    name: (T) -> String,
    modifier: Modifier = Modifier,
    onSelect: (T) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(expanded = open, onExpandedChange = { open = it }, modifier = modifier) {
        OutlinedTextField(
            value = name(selected),
            onValueChange = {},
            readOnly = true,
            singleLine = true,
            label = { Text(label) },
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) },
            modifier = Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable),
        )
        ExposedDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { option ->
                DropdownMenuItem(text = { Text(name(option)) }, onClick = {
                    open = false
                    onSelect(option)
                })
            }
        }
    }
}
