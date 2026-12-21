package app.quik.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Values from DESIGN.md. Change them there first. */
object Tokens {
    val spacingXs = 4.dp
    val spacingSm = 8.dp
    val spacingMd = 16.dp
    val spacingLg = 24.dp
    val spacingXl = 40.dp
    val thumbnail = 72.dp
    val roundedSm = 4.dp
    val roundedMd = 8.dp
    val minTouch = 48.dp
}

private val Light =
    lightColorScheme(
        primary = Color(0xFFB8400B),
        onPrimary = Color(0xFFFFFFFF),
        secondary = Color(0xFF5B6168),
        onSecondary = Color(0xFFFFFFFF),
        background = Color(0xFFF7F5F2),
        onBackground = Color(0xFF1A1C1E),
        surface = Color(0xFFF7F5F2),
        onSurface = Color(0xFF1A1C1E),
        surfaceContainer = Color(0xFFFFFFFF),
        surfaceContainerLow = Color(0xFFFFFFFF),
        surfaceContainerHigh = Color(0xFFFFFFFF),
        surfaceContainerHighest = Color(0xFFFFFFFF),
        onSurfaceVariant = Color(0xFF4A4F55),
        outline = Color(0xFFD6D2CC),
        outlineVariant = Color(0xFFD6D2CC),
        error = Color(0xFFB3261E),
        onError = Color(0xFFFFFFFF),
        // The roles below have no DESIGN.md name of their own. Left unset, Material fills them with its purple
        // baseline (a selected filter chip uses secondaryContainer), so each one takes the DESIGN.md colour of
        // the nearest role. Selection uses the grey secondary: vermilion stays with the one main action.
        primaryContainer = Color(0xFFFFFFFF),
        onPrimaryContainer = Color(0xFF1A1C1E),
        inversePrimary = Color(0xFFFF9466),
        secondaryContainer = Color(0xFF5B6168),
        onSecondaryContainer = Color(0xFFFFFFFF),
        tertiary = Color(0xFF5B6168),
        onTertiary = Color(0xFFFFFFFF),
        tertiaryContainer = Color(0xFFFFFFFF),
        onTertiaryContainer = Color(0xFF1A1C1E),
        errorContainer = Color(0xFFB3261E),
        onErrorContainer = Color(0xFFFFFFFF),
        surfaceVariant = Color(0xFFFFFFFF),
        surfaceTint = Color(0xFFF7F5F2),
        surfaceDim = Color(0xFFF7F5F2),
        surfaceBright = Color(0xFFF7F5F2),
        surfaceContainerLowest = Color(0xFFFFFFFF),
        inverseSurface = Color(0xFF1A1C1E),
        inverseOnSurface = Color(0xFFF7F5F2),
    )

private val Dark =
    darkColorScheme(
        primary = Color(0xFFFF9466),
        onPrimary = Color(0xFF3A1300),
        secondary = Color(0xFFAEB4BA),
        onSecondary = Color(0xFF1A1C1E),
        background = Color(0xFF121314),
        onBackground = Color(0xFFE6E3DF),
        surface = Color(0xFF121314),
        onSurface = Color(0xFFE6E3DF),
        surfaceContainer = Color(0xFF1E2022),
        surfaceContainerLow = Color(0xFF1E2022),
        surfaceContainerHigh = Color(0xFF1E2022),
        surfaceContainerHighest = Color(0xFF1E2022),
        onSurfaceVariant = Color(0xFFB9BDC1),
        outline = Color(0xFF3A3D40),
        outlineVariant = Color(0xFF3A3D40),
        error = Color(0xFFF2B8B5),
        onError = Color(0xFF601410),
        // See the note in Light.
        primaryContainer = Color(0xFF1E2022),
        onPrimaryContainer = Color(0xFFE6E3DF),
        inversePrimary = Color(0xFFB8400B),
        secondaryContainer = Color(0xFFAEB4BA),
        onSecondaryContainer = Color(0xFF1A1C1E),
        tertiary = Color(0xFFAEB4BA),
        onTertiary = Color(0xFF1A1C1E),
        tertiaryContainer = Color(0xFF1E2022),
        onTertiaryContainer = Color(0xFFE6E3DF),
        errorContainer = Color(0xFFF2B8B5),
        onErrorContainer = Color(0xFF601410),
        surfaceVariant = Color(0xFF1E2022),
        surfaceTint = Color(0xFF121314),
        surfaceDim = Color(0xFF121314),
        surfaceBright = Color(0xFF121314),
        surfaceContainerLowest = Color(0xFF1E2022),
        inverseSurface = Color(0xFFE6E3DF),
        inverseOnSurface = Color(0xFF121314),
    )

/**
 * DESIGN.md typography. Line heights are the DESIGN.md multipliers converted to sp: Material interpolates text
 * styles (a text field label moving up), and that fails when em and sp line heights meet.
 */
private val QuikTypography =
    Typography(
        headlineSmall = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.SemiBold, lineHeight = 29.sp),
        bodyLarge = TextStyle(fontSize = 18.sp, fontWeight = FontWeight.Normal, lineHeight = 27.sp),
        bodyMedium = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Normal, lineHeight = 24.sp),
        bodySmall = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Normal, lineHeight = 17.sp),
        labelLarge = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Medium, lineHeight = 20.sp),
        labelMedium = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Medium, lineHeight = 20.sp),
        labelSmall = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Medium, lineHeight = 17.sp),
    )

private val QuikShapes =
    Shapes(
        extraSmall = RoundedCornerShape(Tokens.roundedMd),
        small = RoundedCornerShape(Tokens.roundedMd),
        medium = RoundedCornerShape(Tokens.roundedMd),
        large = RoundedCornerShape(Tokens.roundedMd),
        extraLarge = RoundedCornerShape(Tokens.roundedMd),
    )

@Composable
fun QuikTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = if (isSystemInDarkTheme()) Dark else Light,
        typography = QuikTypography,
        shapes = QuikShapes,
        content = content,
    )
}
