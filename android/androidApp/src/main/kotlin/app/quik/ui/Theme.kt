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

/** Sizes of docs/android.md; the colours below are those of docs/design-system.md. Change them there first. */
object Tokens {
    val spacingXs = 4.dp
    val spacingSm = 8.dp
    val spacingMd = 16.dp
    val spacingLg = 24.dp
    val spacingXl = 40.dp
    val thumbnail = 72.dp
    val cardThumbnail = 56.dp
    val roundedSm = 4.dp
    val roundedMd = 8.dp
    val minTouch = 48.dp

    /** Depth comes from colour and lines, never from a shadow. */
    val flat = 0.dp
}

private val Light =
    lightColorScheme(
        primary = Color(0xFF476B5A),
        onPrimary = Color(0xFFFFFFFF),
        secondary = Color(0xFF6B675F),
        onSecondary = Color(0xFFF6F4EF),
        background = Color(0xFFF6F4EF),
        onBackground = Color(0xFF2B2A27),
        surface = Color(0xFFF6F4EF),
        onSurface = Color(0xFF2B2A27),
        surfaceContainer = Color(0xFFFFFDF8),
        surfaceContainerLow = Color(0xFFFFFDF8),
        surfaceContainerHigh = Color(0xFFFFFDF8),
        surfaceContainerHighest = Color(0xFFFFFDF8),
        onSurfaceVariant = Color(0xFF6B675F),
        outline = Color(0xFF8F897E),
        outlineVariant = Color(0xFFE2DDD2),
        error = Color(0xFF9A3B2F),
        onError = Color(0xFFFFFFFF),
        // The roles below have no name of their own in docs/design-system.md. Left unset, Material fills them with
        // its purple baseline (a selected filter chip uses secondaryContainer), so each one takes the colour of the
        // nearest role. Selection uses the pale accent: the green itself stays with the one main action.
        primaryContainer = Color(0xFFE3ECE6),
        onPrimaryContainer = Color(0xFF2B2A27),
        inversePrimary = Color(0xFF8DB4A0),
        secondaryContainer = Color(0xFFE3ECE6),
        onSecondaryContainer = Color(0xFF2B2A27),
        tertiary = Color(0xFF6B675F),
        onTertiary = Color(0xFFF6F4EF),
        tertiaryContainer = Color(0xFFFFFDF8),
        onTertiaryContainer = Color(0xFF2B2A27),
        errorContainer = Color(0xFF9A3B2F),
        onErrorContainer = Color(0xFFFFFFFF),
        surfaceVariant = Color(0xFFFFFDF8),
        surfaceTint = Color(0xFFF6F4EF),
        surfaceDim = Color(0xFFF6F4EF),
        surfaceBright = Color(0xFFF6F4EF),
        surfaceContainerLowest = Color(0xFFFFFDF8),
        inverseSurface = Color(0xFF262522),
        inverseOnSurface = Color(0xFFEBE7DF),
    )

private val Dark =
    darkColorScheme(
        primary = Color(0xFF8DB4A0),
        onPrimary = Color(0xFF14201A),
        secondary = Color(0xFFA59F94),
        onSecondary = Color(0xFF1C1B19),
        background = Color(0xFF1C1B19),
        onBackground = Color(0xFFEBE7DF),
        surface = Color(0xFF1C1B19),
        onSurface = Color(0xFFEBE7DF),
        surfaceContainer = Color(0xFF262522),
        surfaceContainerLow = Color(0xFF262522),
        surfaceContainerHigh = Color(0xFF262522),
        surfaceContainerHighest = Color(0xFF262522),
        onSurfaceVariant = Color(0xFFA59F94),
        outline = Color(0xFF8A8478),
        outlineVariant = Color(0xFF3A3833),
        error = Color(0xFFE59A8C),
        onError = Color(0xFF1C1B19),
        // See the note in Light.
        primaryContainer = Color(0xFF2C3A33),
        onPrimaryContainer = Color(0xFFEBE7DF),
        inversePrimary = Color(0xFF476B5A),
        secondaryContainer = Color(0xFF2C3A33),
        onSecondaryContainer = Color(0xFFEBE7DF),
        tertiary = Color(0xFFA59F94),
        onTertiary = Color(0xFF1C1B19),
        tertiaryContainer = Color(0xFF262522),
        onTertiaryContainer = Color(0xFFEBE7DF),
        errorContainer = Color(0xFFE59A8C),
        onErrorContainer = Color(0xFF1C1B19),
        surfaceVariant = Color(0xFF262522),
        surfaceTint = Color(0xFF1C1B19),
        surfaceDim = Color(0xFF1C1B19),
        surfaceBright = Color(0xFF1C1B19),
        surfaceContainerLowest = Color(0xFF262522),
        inverseSurface = Color(0xFFFFFDF8),
        inverseOnSurface = Color(0xFF2B2A27),
    )

/**
 * The typography of docs/android.md. Line heights are its multipliers converted to sp: Material interpolates text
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
