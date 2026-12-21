package app.quik.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.material3.Button as M3Button
import androidx.compose.material3.OutlinedButton as M3OutlinedButton

/** DESIGN.md button-primary: primary color, rounded.md, at least 48dp tall. */
@Composable
fun Button(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    content: @Composable RowScope.() -> Unit,
) = M3Button(
    onClick = onClick,
    modifier = modifier.heightIn(min = Tokens.minTouch),
    enabled = enabled,
    shape = MaterialTheme.shapes.medium,
    content = content,
)

/** DESIGN.md button-secondary: surface-container with an outline border, rounded.md. */
@Composable
fun OutlinedButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    content: @Composable RowScope.() -> Unit,
) = M3OutlinedButton(
    onClick = onClick,
    modifier = modifier.heightIn(min = Tokens.minTouch),
    enabled = enabled,
    shape = MaterialTheme.shapes.medium,
    border = BorderStroke(ButtonDefaults.outlinedButtonBorder(enabled).width, MaterialTheme.colorScheme.outline),
    colors = ButtonDefaults.outlinedButtonColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    content = content,
)
