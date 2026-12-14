import { BlendFunction, Effect } from 'postprocessing'
import { Color, Uniform } from 'three'
import { FEEL } from '../../data/feel'

const fragmentShader = `
  uniform vec3 shadowTint;
  uniform vec3 highlightTint;
  uniform float shadowStrength;
  uniform float highlightStrength;

  float gradeLuminance(vec3 color) {
    return dot(color, vec3(0.2126, 0.7152, 0.0722));
  }

  void mainImage(
    const in vec4 inputColor,
    const in vec2 uv,
    out vec4 outputColor
  ) {
    float luminance = gradeLuminance(inputColor.rgb);
    float shadowMask = 1.0 - smoothstep(0.08, 0.58, luminance);
    float highlightMask = smoothstep(0.42, 1.0, luminance);
    vec3 normalizedShadow = shadowTint / max(0.001, gradeLuminance(shadowTint));
    vec3 normalizedHighlight =
      highlightTint / max(0.001, gradeLuminance(highlightTint));
    vec3 graded = mix(
      inputColor.rgb,
      inputColor.rgb * normalizedShadow,
      shadowMask * shadowStrength
    );
    graded = mix(
      graded,
      graded * normalizedHighlight,
      highlightMask * highlightStrength
    );
    outputColor = vec4(graded, inputColor.a);
  }
`

export class CoastalGradeEffect extends Effect {
  constructor() {
    super('CoastalGradeEffect', fragmentShader, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, Uniform>([
        ['shadowTint', new Uniform(new Color(FEEL.post.colorGrade.shadowTint))],
        [
          'highlightTint',
          new Uniform(new Color(FEEL.post.colorGrade.highlightTint)),
        ],
        ['shadowStrength', new Uniform(FEEL.post.colorGrade.shadowStrength)],
        [
          'highlightStrength',
          new Uniform(FEEL.post.colorGrade.highlightStrength),
        ],
      ]),
    })
  }
}
