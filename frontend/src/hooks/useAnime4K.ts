import { useEffect, useState } from 'react'
import { Anime4KMode } from '../utils/playerPreferences'

export function isWebGPUSupported(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator
}

interface UseAnime4KOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>
  canvasRef: React.RefObject<HTMLCanvasElement | null>
  mode: Anime4KMode
  onFallbackError?: (message: string) => void
}

/**
 * Runs Anime4K WebGPU super-resolution / line-restoration shaders in real time
 * on top of an HTMLVideoElement, outputting to an overlay HTMLCanvasElement.
 * Lazily imports `anime4k-webgpu` only when mode !== 'off'.
 */
export function useAnime4K({
  videoRef,
  canvasRef,
  mode,
  onFallbackError,
}: UseAnime4KOptions) {
  const [active, setActive] = useState(false)
  const supported = isWebGPUSupported()

  useEffect(() => {
    if (mode === 'off' || !supported) {
      setActive(false)
      return
    }

    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas) {
      setActive(false)
      return
    }

    let cancelled = false
    let rafId: number | null = null
    let vfcId: number | null = null
    let inputTexture: any = null
    let gpuDevice: any = null

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      if (
        vfcId !== null &&
        typeof (video as any).cancelVideoFrameCallback === 'function'
      ) {
        try {
          ;(video as any).cancelVideoFrameCallback(vfcId)
        } catch {
          // ignore
        }
        vfcId = null
      }
    }

    const destroyResources = () => {
      stopLoop()
      if (inputTexture && typeof inputTexture.destroy === 'function') {
        try {
          inputTexture.destroy()
        } catch {
          // ignore
        }
        inputTexture = null
      }
    }

    const startPipeline = async () => {
      try {
        // Wait until video has valid dimensions
        if (!video.videoWidth || !video.videoHeight) {
          await new Promise<void>((resolve) => {
            const onMeta = () => {
              video.removeEventListener('loadedmetadata', onMeta)
              video.removeEventListener('loadeddata', onMeta)
              resolve()
            }
            video.addEventListener('loadedmetadata', onMeta, { once: true })
            video.addEventListener('loadeddata', onMeta, { once: true })
          })
        }
        if (cancelled) return

        const nativeW = video.videoWidth
        const nativeH = video.videoHeight
        if (!nativeW || !nativeH) return

        const gpu = (navigator as any).gpu
        const adapter = await gpu?.requestAdapter?.()
        if (!adapter || cancelled) {
          if (!cancelled) {
            setActive(false)
            onFallbackError?.(
              'Улучшение чёткости не поддерживается на этом устройстве'
            )
          }
          return
        }

        gpuDevice = await adapter.requestDevice()
        if (cancelled) return

        const context = canvas.getContext('webgpu') as any
        if (!context) {
          setActive(false)
          onFallbackError?.('Не удалось включить улучшение чёткости')
          return
        }

        const mod = await import('anime4k-webgpu')
        if (cancelled) return

        // Cap target at 2x native (max 3840x2160) so GPU stays smooth at 60fps
        const scale = mode === 'mode-c' ? 1.5 : 2
        const targetW = Math.min(3840, Math.round(nativeW * scale))
        const targetH = Math.min(2160, Math.round(nativeH * scale))

        canvas.width = targetW
        canvas.height = targetH

        const format = gpu.getPreferredCanvasFormat()
        context.configure({
          device: gpuDevice,
          format,
          alphaMode: 'opaque',
        })

        // GPUTextureUsage: TEXTURE_BINDING (4) | COPY_DST (2) | RENDER_ATTACHMENT (16)
        inputTexture = gpuDevice.createTexture({
          size: [nativeW, nativeH, 1],
          format: 'rgba16float',
          usage: 4 | 2 | 16,
        })

        const PresetCls =
          mode === 'mode-aa'
            ? mod.ModeAA
            : mode === 'mode-a'
              ? mod.ModeA
              : mod.ModeC

        const pipeline = new PresetCls({
          device: gpuDevice,
          inputTexture,
          nativeDimensions: { width: nativeW, height: nativeH },
          targetDimensions: { width: targetW, height: targetH },
        })

        const outTexture = pipeline.getOutputTexture()
        const sampler = gpuDevice.createSampler({
          magFilter: 'linear',
          minFilter: 'linear',
        })

        const blitShader = gpuDevice.createShaderModule({
          code: `
            struct Out {
              @builtin(position) pos: vec4<f32>,
              @location(0) uv: vec2<f32>,
            };
            @vertex
            fn vs(@builtin(vertex_index) idx: u32) -> Out {
              var pos = array<vec2<f32>, 6>(
                vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
                vec2<f32>(-1.0, 1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0)
              );
              var uv = array<vec2<f32>, 6>(
                vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 1.0), vec2<f32>(0.0, 0.0),
                vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 1.0), vec2<f32>(1.0, 0.0)
              );
              var o: Out;
              o.pos = vec4<f32>(pos[idx], 0.0, 1.0);
              o.uv = uv[idx];
              return o;
            }
            @group(0) @binding(0) var samp: sampler;
            @group(0) @binding(1) var tex: texture_2d<f32>;
            @fragment
            fn fs(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
              return textureSample(tex, samp, uv);
            }
          `,
        })

        const blitPipeline = gpuDevice.createRenderPipeline({
          layout: 'auto',
          vertex: { module: blitShader, entryPoint: 'vs' },
          fragment: {
            module: blitShader,
            entryPoint: 'fs',
            targets: [{ format }],
          },
          primitive: { topology: 'triangle-list' },
        })

        const blitBindGroup = gpuDevice.createBindGroup({
          layout: blitPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: sampler },
            { binding: 1, resource: outTexture.createView() },
          ],
        })

        let consecutiveErrors = 0
        setActive(true)

        const renderFrame = () => {
          if (cancelled) return
          if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
            if (video.videoWidth !== nativeW || video.videoHeight !== nativeH) {
              // Quality/resolution changed -> rebuild pipeline cleanly
              destroyResources()
              startPipeline()
              return
            }
            try {
              gpuDevice.queue.copyExternalImageToTexture(
                { source: video },
                { texture: inputTexture },
                [nativeW, nativeH]
              )
              const encoder = gpuDevice.createCommandEncoder()
              pipeline.pass(encoder)
              const view = context.getCurrentTexture().createView()
              const pass = encoder.beginRenderPass({
                colorAttachments: [
                  {
                    view,
                    loadOp: 'clear',
                    clearValue: { r: 0, g: 0, b: 0, a: 1 },
                    storeOp: 'store',
                  },
                ],
              })
              pass.setPipeline(blitPipeline)
              pass.setBindGroup(0, blitBindGroup)
              pass.draw(6)
              pass.end()
              gpuDevice.queue.submit([encoder.finish()])
              consecutiveErrors = 0
            } catch {
              consecutiveErrors += 1
              if (consecutiveErrors >= 5) {
                destroyResources()
                setActive(false)
                onFallbackError?.(
                  'Улучшение чёткости недоступно для этого источника видео'
                )
                return
              }
            }
          }

          if (typeof (video as any).requestVideoFrameCallback === 'function') {
            vfcId = (video as any).requestVideoFrameCallback(renderFrame)
          } else {
            rafId = requestAnimationFrame(renderFrame)
          }
        }

        renderFrame()
      } catch {
        if (!cancelled) {
          setActive(false)
          onFallbackError?.('Не удалось включить улучшение чёткости')
        }
      }
    }

    startPipeline()

    return () => {
      cancelled = true
      destroyResources()
      setActive(false)
    }
  }, [videoRef, canvasRef, mode, supported, onFallbackError])

  return { active, supported }
}
