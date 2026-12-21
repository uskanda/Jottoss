package app.quik.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp

/** A card (docs/android.md): one item of a list. */
@Composable
fun Card(
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Surface(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = Tokens.minTouch)
                .let { if (onClick != null) it.clickable(onClick = onClick) else it },
        color = MaterialTheme.colorScheme.surfaceContainer,
        shape = MaterialTheme.shapes.medium,
        border = BorderStroke(Dp.Hairline, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Column(modifier = Modifier.padding(Tokens.spacingMd)) { content() }
    }
}

/** A card with a title and an optional supporting line. */
@Composable
fun ListRow(
    title: String,
    supporting: String? = null,
    onClick: (() -> Unit)? = null,
) = Card(onClick) {
    Text(title, style = MaterialTheme.typography.bodyMedium)
    if (supporting != null) {
        Text(supporting, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** What went wrong and what to do next (docs/android.md). */
@Composable
fun ErrorBanner(text: String) {
    Surface(color = MaterialTheme.colorScheme.error, shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth()) {
        Text(
            text,
            color = MaterialTheme.colorScheme.onError,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(Tokens.spacingSm),
        )
    }
}

/** A state in words (docs/android.md); failure uses the error colour. */
@Composable
fun StatusChip(
    text: String,
    isError: Boolean = false,
) {
    Surface(color = MaterialTheme.colorScheme.surface, shape = RoundedCornerShape(percent = 50)) {
        Text(
            text,
            style = MaterialTheme.typography.labelSmall,
            color = if (isError) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = Tokens.spacingSm, vertical = Tokens.spacingXs),
        )
    }
}

/** One quiet sentence about the state of a list: loading, empty, how many. Read out when it changes. */
@Composable
fun StatusText(text: String) =
    Text(
        text,
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(vertical = Tokens.spacingXs).semantics { liveRegion = LiveRegionMode.Polite },
    )

/**
 * The server did not do what was asked. Being offline is ordinary and gets a plain card with what still works
 * ([detail]); anything else is an error the user may have to fix.
 */
@Composable
fun ServerNotice(
    offline: Boolean,
    message: String,
    detail: String?,
    loading: Boolean,
    onRetry: () -> Unit,
) {
    if (!offline) ErrorBanner(message)
    Card(onClick = null) {
        if (offline) Text(message, style = MaterialTheme.typography.bodyMedium)
        if (detail != null) {
            Text(detail, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        TextButton(onClick = onRetry, enabled = !loading, modifier = Modifier.heightIn(min = Tokens.minTouch)) {
            Text(if (loading) "読み込み中…" else "もう一度読む")
        }
    }
}
