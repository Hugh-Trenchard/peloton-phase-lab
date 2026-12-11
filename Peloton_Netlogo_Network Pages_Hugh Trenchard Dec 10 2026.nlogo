;;
;; Revised peloton simulation code
;;
;; Main changes incorporated:
;;
;;   1. Fixed-draft mode is cleanly switchable with use-fixed-draft?.
;;      When use-fixed-draft? = true, d = 0.62 is used everywhere PCR and
;;      threshold/deceleration calculations require a drafting coefficient.
;;
;;   2. Dynamic-draft mode uses an Olds-style distance-sensitive coefficient,
;;      clamped between 0.62 and 1.0, with d = 1 outside the effective drafting
;;      distance. Here d = 1 means no drafting benefit.
;;
;;   3. The main Cx calculation uses an empirical-style position rule:
;;      riders are counted as ahead only if they are clearly ahead by more than
;;      cx-rank-gap-threshold and within cx-lateral-threshold laterally.
;;      This avoids forcing every rider into a unique exact xcor rank.
;;
;;   4. W-rescaling is included for cross-size comparison:
;;        W*  = W * (N_scratch / N)
;;        Cx* = 1 + ln(W* + 1)
;;      where N_scratch = 12 and N is the current number of turtles.
;;
;;   5. Updated CxP based on normalized Cx is included:
;;        normalized-cxp = mean PCR * normalized-braid-complexity
;;
;; Required interface variables assumed from your model:
;;   peloton-size
;;   cohesion-zone
;;   in-cone-angle
;;   draft-zone
;;   wind-speed*
;;   gradient
;;   cross-wind-angle
;;   deceleration-factor
;;
;; Optional Interface plot for export:
;;   Plot name: RMSE Export
;;   Pen names:
;;     PCR
;;     Cx
;;     Normalized Cx
;;     CxP
;;     Normalized CxP
;;     W
;;     Rescaled W
;;     Draft Coefficient
;;

breed [data-points data-point]
breed [centroids centroid]

turtles-own [
  cyclists
  nearest-neighbor
  neighborhood
  speed
  MSO
  pcr
  draft-coefficient
  x-acc
  y-acc
  crosswind-angle
  p_reduction
  p1

  ;; Main empirical-style Cx position variables
  current-position
  previous-position
  crossings
  new-speed
  initialized?
]

globals [
  peloton-speed
  any-centroids-moved?
  create-data-points

  ;; Main empirical-style Cx outputs
  total-positional-changes
  total-crossings
  braid-complexity
  cxp

  ;; W-rescaling / normalized Cx outputs
  scratch-baseline-size
  w-rescaling-factor
  rescaled-w
  normalized-braid-complexity
  normalized-cxp

  ;; Cx parameters
  cx-rank-gap-threshold
  cx-lateral-threshold

  ;; Drafting-mode parameters
  use-fixed-draft?
  fixed-draft-coefficient
  draft-cutoff-distance

  ;; Diagnostics / export controls
  enable-diagnostic-plots?
  enable-console-diagnostics?
]

;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; MAIN LOOP
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;

to go
  ask turtles [calculate-position]
  ask turtles [look-for-draft]
  ask turtles [set-speeds]

  set any-centroids-moved? false

  ;; Main empirical-style Cx.
  set total-positional-changes 0
  set total-crossings 0

  calculate-positions
  calculate-braid-complexity
  calculate-cxp

  ;; W-rescaled / normalized Cx and updated CxP.
  calculate-normalized-cx
  calculate-normalized-cxp

  ;; Optional RMSE export plot.
  ;; For BehaviorSpace runs, leave enable-diagnostic-plots? false.
  if enable-diagnostic-plots? [
    plot-rmse-export
  ]

  if enable-console-diagnostics? [
    print-cx-diagnostics
  ]

  tick

  if ticks = 646 [stop]
end

;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; DRAFTING MODE CONTROL
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;

to look-for-draft
  set draft-coefficient active-draft-coefficient
end


to-report active-draft-coefficient
  ;; Use this reporter wherever the model needs d.

  ifelse use-fixed-draft?
  [
    report fixed-draft-coefficient
  ]
  [
    report calculate-draft
  ]
end


to-report olds-draft-coefficient [dist]
  ;; Olds-style drafting coefficient:
  ;;
  ;;   d = 0.62 - 0.0104 * dist + 0.0452 * dist^2
  ;;
  ;; d = 0.62 means maximal/near-optimal drafting.
  ;; d = 1.00 means no drafting benefit.
  ;; Outside the effective drafting distance, report 1 rather than 0.

  if dist >= draft-cutoff-distance [
    report 1
  ]

  let d fixed-draft-coefficient - 0.0104 * dist + 0.0452 * dist * dist

  if d < fixed-draft-coefficient [set d fixed-draft-coefficient]
  if d > 1 [set d 1]

  report d
end


to-report calculate-draft
  ;; Dynamic Olds-style drafting calculation.
  ;;
  ;; This reporter only reports d. It does not move riders.
  ;; It also avoids using the mutable neighborhood variable, because
  ;; neighborhood is reused for cohesion and separation.

  let draft 1

  let candidates-60 other turtles in-cone draft-zone 60
  let candidates-10 other turtles in-cone draft-zone 10

  ifelse count candidates-60 > 1
  [
    let nearest-draft-rider min-one-of candidates-60 [distance myself]
    if nearest-draft-rider != nobody [
      let dist distance nearest-draft-rider
      set draft olds-draft-coefficient dist
    ]
  ]
  [
    if any? candidates-10 [
      let nearest-draft-rider min-one-of candidates-10 [distance myself]
      if nearest-draft-rider != nobody [
        let dist distance nearest-draft-rider
        set draft olds-draft-coefficient dist
      ]
    ]
  ]

  report draft
end

;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; MAIN EMPIRICAL-STYLE Cx
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;

to calculate-positions
  ;; Empirical-style position calculation with lateral filtering.
  ;;
  ;; A rider is counted as ahead only if:
  ;;   1. the rider is ahead by more than cx-rank-gap-threshold; and
  ;;   2. the rider is within cx-lateral-threshold laterally.
  ;;
  ;; This allows near-abreast riders to share an ordinal position and better
  ;; approximates empirical video-coded ordinal position data.

  ask turtles [
    let my-x xcor
    let my-y ycor

    let ahead count other turtles with [
      xcor > my-x + cx-rank-gap-threshold and
      abs (ycor - my-y) < cx-lateral-threshold
    ]

    if not initialized? [
      set current-position ahead
      set previous-position ahead
      set initialized? true
    ]

    if initialized? [
      set current-position ahead

      if current-position != previous-position [
        set total-positional-changes total-positional-changes + 1
      ]

      set previous-position current-position
    ]
  ]
end


to calculate-crossings
  ask turtles [
    if any? turtles with [
      previous-position > [previous-position] of myself and
      current-position < [current-position] of myself
    ] [
      set crossings crossings + 1
      set total-crossings total-crossings + 1
    ]
  ]
end


to calculate-braid-complexity
  ;; Raw/revised empirical-style Cx:
  ;; Cx = 1 + ln(W + 1)

  set braid-complexity 1 + ln (total-positional-changes + 1)
end


to calculate-cxp
  ;; Raw/revised empirical-style CxP:
  ;; CxP = mean PCR * Cx

  let average-pcr mean [pcr] of turtles
  set cxp braid-complexity * average-pcr
end

;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; W-RESCALING AND NORMALIZED Cx
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;

to calculate-normalized-cx
  ;; Rescale W to the empirical scratch-race baseline.
  ;;
  ;; Manuscript form:
  ;;   W*  = W * (N_scratch / N)
  ;;   Cx* = 1 + ln(W* + 1)
  ;;
  ;; Here:
  ;;   W = total-positional-changes
  ;;   N_scratch = scratch-baseline-size = 12
  ;;   N = count turtles
  ;;
  ;; For 12-rider simulations:
  ;;   W* = W * (12 / 12) = W
  ;;   Cx* = Cx
  ;;
  ;; Therefore no special case is required for 12-rider simulations.

  let current-n count turtles

  ifelse current-n > 0
  [
    set w-rescaling-factor scratch-baseline-size / current-n
  ]
  [
    set w-rescaling-factor 1
  ]

  set rescaled-w total-positional-changes * w-rescaling-factor

  set normalized-braid-complexity 1 + ln (rescaled-w + 1)
end


to calculate-normalized-cxp
  ;; Updated CxP based on normalized Cx:
  ;; CxP* = mean PCR * Cx*

  let average-pcr mean [pcr] of turtles

  set normalized-cxp average-pcr * normalized-braid-complexity
end

;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; MOVEMENT / COHESION / SEPARATION
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;

to calculate-position
  set x-acc 0
  set y-acc 0

  set neighborhood other turtles in-cone cohesion-zone in-cone-angle

  if any? neighborhood [
    calculate-average-pos
    calculate-separation-factor
  ]
end


to put-middle-bias
  let delta 0.005
  if ycor > 0 [set y-acc y-acc - delta]
  if ycor < 0 [set y-acc y-acc + delta]
end


to calculate-average-pos
  let x-average mean [xcor] of neighborhood
  set x-acc x-acc + (x-average - xcor) * 0.11

  let y-average mean [ycor] of neighborhood
  set y-acc y-acc + (y-average - ycor) * 0.07
end


to calculate-separation-factor
  ;; Separation logic, with a small safeguard against zero-distance overlap.

  set neighborhood other turtles in-cone 1.5 240 with [distance myself > 0]

  if any? neighborhood [
    let x-total sum [xcor / distance myself] of neighborhood
    let y-total sum [ycor / distance myself] of neighborhood
    let x-average sum [[xcor] of myself / distance myself] of neighborhood
    let y-average sum [[ycor] of myself / distance myself] of neighborhood

    set x-acc x-acc + ((x-average - x-total) * random-float 0.1)
    set y-acc y-acc + ((y-average - y-total) * random-float 0.1)
  ]
end

;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; SPEED SCHEDULE AND RIDER SPEED UPDATES
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;

to update-peloton-speed-schedule
  ;; Scratch 12-rider 0% speed schedule.
  ;; For other datasets, replace this schedule and adjust the stop condition
  ;; in go as needed.

  if ticks = 0   [set peloton-speed 8.3]
  if ticks = 17  [set peloton-speed 8.33]
  if ticks = 42  [set peloton-speed 8.3]
  if ticks = 58  [set peloton-speed 8.66]
  if ticks = 81  [set peloton-speed 8.86]
  if ticks = 99  [set peloton-speed 8.66]
  if ticks = 119 [set peloton-speed 8.3]
  if ticks = 134 [set peloton-speed 8.66]
  if ticks = 158 [set peloton-speed 8.86]

  if ticks = 173 [set peloton-speed 11.78]
  if ticks = 190 [set peloton-speed 12.5]
  if ticks = 201 [set peloton-speed 11.78]
  if ticks = 218 [set peloton-speed 11.08]
  if ticks = 230 [set peloton-speed 9.53]
  if ticks = 251 [set peloton-speed 8.3]

  if ticks = 267 [set peloton-speed 11.11]
  if ticks = 285 [set peloton-speed 12.08]
  if ticks = 296 [set peloton-speed 11.78]
  if ticks = 313 [set peloton-speed 11.08]
  if ticks = 325 [set peloton-speed 10]
  if ticks = 345 [set peloton-speed 12.5]
  if ticks = 376 [set peloton-speed 11.08]
  if ticks = 388 [set peloton-speed 10.52]
  if ticks = 407 [set peloton-speed 8.86]
  if ticks = 422 [set peloton-speed 8.66]
  if ticks = 445 [set peloton-speed 10.22]
  if ticks = 458 [set peloton-speed 11.11]
  if ticks = 476 [set peloton-speed 12.08]
  if ticks = 488 [set peloton-speed 10.52]
  if ticks = 506 [set peloton-speed 12.08]
  if ticks = 517 [set peloton-speed 13.33]
  if ticks = 532 [set peloton-speed 10.22]
  if ticks = 545 [set peloton-speed 12.5]
  if ticks = 561 [set peloton-speed 11.08]
  if ticks = 572 [set peloton-speed 11.78]
  if ticks = 590 [set peloton-speed 11.08]
  if ticks = 602 [set peloton-speed 10.52]
  if ticks = 612 [set peloton-speed 14.78]
  if ticks = 630 [set peloton-speed 14.28]
end


to set-speeds
  update-peloton-speed-schedule

  set draft-coefficient active-draft-coefficient

  set pcr (power * draft-coefficient) / MSO

  set speed peloton-speed + x-acc

  ;; Local leader movement routine, made safer for NetLogo 5.1.
  let local-leader max-one-of turtles in-cone 3 90 [xcor]

  ifelse local-leader != nobody and self = local-leader and pcr < 1
  [
    set speed peloton-speed + x-acc + random-normal 0 0.1
    set xcor xcor + x-acc + random-normal 0 0.1
    set ycor ycor + y-acc + random-normal 0 0.1
    put-middle-bias
  ]
  [
    set xcor xcor + x-acc + random-normal 0 0.1
    set ycor ycor + y-acc + random-normal 0 0.1
  ]

  ;; Deceleration routine.
  if pcr > 1 and any? neighborhood [
    set new-speed speed - (V_reduction + random-float deceleration-factor)
    set xcor xcor - (V_reduction + random-float deceleration-factor)
    put-middle-bias
  ]
end

;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; POWER AND POWER-SPEED CONVERSIONS
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;

to-report power
  set speed peloton-speed + x-acc

  let A 0.639
  let Cw 0.5
  let cm 0.015
  let Rho 1.226
  let Crr 0.004
  let Wkg 75
  let fw 0.5 * Cw * A * Rho * ((speed + wind-speed*) ^ 2)
  let Crv 0.1
  let Crvn Crv * (cos gradient)
  let frl Wkg * 9.8 * Crr
  let Frg 9.8 * Wkg * ((Crr * cos gradient) + (sin gradient))
  let fsl Wkg * 9.8 * gradient
  let power-output (fw + fsl + frl) * speed

  report power-output
end


to-report V_eff
  let active-draft draft-coefficient
  if active-draft <= 0 [set active-draft fixed-draft-coefficient]

  let Peff (MSO * pcr) / active-draft

  let A 0.639
  let Cw 0.5
  let cm 0.015
  let Rho 1.226
  let Crr 0.004
  let Wkg 75
  let Crv 0.1
  let Crvn Crv * (cos gradient)
  let frl Wkg * 9.8 * Crr
  let Frg 9.8 * Wkg * ((Crr * cos gradient) + (sin gradient))
  let fsl Wkg * 9.8 * gradient
  let a1 0.5 * A * Cw * Rho

  let b 2 * a1 * wind-speed*
  let c 9.8 * Wkg * (Crr + gradient)
  let d Peff * -1

  let f (3 * c / a1 - b ^ 2 / a1 ^ 2) / 3
  let g ((2 * (b ^ 3) / (a1 ^ 3)) - (9 * b * (c / a1 ^ 2)) + (27 * (d / a1))) / 27
  let h ((g ^ 2) / 4) + ((f ^ 3) / 27)

  let r (-(g / 2) + (h ^ (1 / 2)))
  let s r ^ (1 / 3)
  let t (-(g / 2) - (h ^ (1 / 2)))

  let u 0
  ifelse t >= 0
  [set u t ^ (1 / 3)]
  [set u (-1 * ((- t) ^ (1 / 3)))]

  let PeffV s + u - (b / 3 * a1)

  report PeffV
end


to-report P1V
  let active-draft draft-coefficient
  if active-draft <= 0 [set active-draft fixed-draft-coefficient]

  set P1 (MSO / active-draft)

  let A 0.639
  let Cw 0.5
  let cm 0.015
  let Rho 1.226
  let Crr 0.004
  let Wkg 75
  let Crv 0.1
  let Crvn Crv * (cos gradient)
  let frl Wkg * 9.8 * Crr
  let Frg 9.8 * Wkg * ((Crr * cos gradient) + (sin gradient))
  let fsl Wkg * 9.8 * gradient
  let a1 0.5 * A * Cw * Rho
  let c 9.8 * Wkg * (Crr + gradient)
  let b 2 * a1 * wind-speed*
  let d P1 * -1

  let f (3 * c / a1 - b ^ 2 / a1 ^ 2) / 3
  let g ((2 * (b ^ 3) / (a1 ^ 3)) - (9 * b * (c / a1 ^ 2)) + (27 * (d / a1))) / 27
  let h ((g ^ 2) / 4) + ((f ^ 3) / 27)

  let r (-(g / 2) + h ^ (1 / 2))
  let s r ^ (1 / 3)
  let t (-(g / 2) - h ^ (1 / 2))

  let u 0
  ifelse t >= 0
  [set u t ^ (1 / 3)]
  [set u (-1 * ((- t) ^ (1 / 3)))]

  let PV s + u - (b / 3 * a1)

  report PV
end


to-report V_reduction
  set p_reduction (V_eff - P1V)
  report p_reduction
end

;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; CROSSWIND / POSITION REPORTERS
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;

to-report cross-wind-factor
  let cw-factor 0

  if ycor != 0 [
    set cw-factor (1 / tan (360 - cross-wind-angle)) * 0.01
  ]

  report cw-factor
end


to find-nearest-neighbor
  set nearest-neighbor min-one-of turtles [distance myself]
end


to-report count-cyclists-ahead
  let cyclists-ahead count turtles in-cone 50 180
  report cyclists-ahead + 1
end


to-report count-all-cyclists
  let all-cyclists count turtles in-cone 50 360
  report all-cyclists + 1
end

;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; DIAGNOSTIC REPORTERS AND EXPORT PLOT
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;

to-report original-cx
  report braid-complexity
end


to-report normalized-cx
  report normalized-braid-complexity
end


to-report original-W
  report total-positional-changes
end


to-report normalized-W
  report rescaled-w
end


to-report original-cxp
  report cxp
end


to-report normalized-cxp-report
  report normalized-cxp
end


to-report pcr-mean
  report mean [pcr] of turtles
end


to-report draft-mean
  report mean [draft-coefficient] of turtles
end


to plot-rmse-export
  ;; Optional plot export.
  ;;
  ;; If enable-diagnostic-plots? = true, create a plot called:
  ;;   RMSE Export
  ;;
  ;; with pens:
  ;;   PCR
  ;;   Cx
  ;;   Normalized Cx
  ;;   CxP
  ;;   Normalized CxP
  ;;   W
  ;;   Rescaled W
  ;;   Draft Coefficient

  set-current-plot "RMSE Export"

  set-current-plot-pen "PCR"
  plot mean [pcr] of turtles

  set-current-plot-pen "Cx"
  plot braid-complexity

  set-current-plot-pen "Normalized Cx"
  plot normalized-braid-complexity

  set-current-plot-pen "CxP"
  plot cxp

  set-current-plot-pen "Normalized CxP"
  plot normalized-cxp

  set-current-plot-pen "W"
  plot total-positional-changes

  set-current-plot-pen "Rescaled W"
  plot rescaled-w

  set-current-plot-pen "Draft Coefficient"
  plot mean [draft-coefficient] of turtles
end


to print-cx-diagnostics
  if ticks mod 25 = 0 [
    print (word
      "tick=" ticks
      " | W=" total-positional-changes
      " | W*=" precision rescaled-w 4
      " | Cx=" precision braid-complexity 4
      " | Cx*=" precision normalized-braid-complexity 4
      " | CxP=" precision cxp 4
      " | CxP*=" precision normalized-cxp 4
      " | rescale-factor=" precision w-rescaling-factor 4
      " | mean-PCR=" precision (mean [pcr] of turtles) 4
      " | mean-draft=" precision (mean [draft-coefficient] of turtles) 4
    )
  ]
end

;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; SETUP
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;

to setup
  clear-all

  ;; Diagnostics
  ;; For BehaviorSpace runs, keep these false.
  set enable-diagnostic-plots? true
  set enable-console-diagnostics? false

  ;; Drafting settings
  set use-fixed-draft? true
  set fixed-draft-coefficient 0.62
  set draft-cutoff-distance 3.0

  ;; Main empirical-style Cx settings.
  ;;
  ;; Fore-aft threshold:
  ;;   A rider must be more than this distance ahead in xcor to count as ahead.
  ;;   Here 1.0 model unit is treated as 1.0 metre.
  set cx-rank-gap-threshold 1.0

  ;; Lateral threshold:
  ;;   A rider must be within this lateral distance to count in the same
  ;;   fore-aft ordering line.
  ;;   Here 1.0 model unit is treated as 1.0 metre.
  set cx-lateral-threshold 1.0

  ;; W-rescaling / normalized Cx settings.
  ;;
  ;; The empirical scratch race is the calibration baseline.
  ;; For 12-rider simulations, the factor is 12 / 12 = 1, so normalized Cx
  ;; equals raw/revised Cx.
  set scratch-baseline-size 12
  set w-rescaling-factor 1
  set rescaled-w 0
  set normalized-braid-complexity 1
  set normalized-cxp 0

  set total-positional-changes 0
  set total-crossings 0
  set braid-complexity 1
  set cxp 0

  set-default-shape turtles "turtle"
  set-patch-size 12
  resize-world -500 500 -20 20

  ask n-of peloton-size patches with [abs pycor < 6 and abs pxcor < 6] [
    sprout 1
  ]

  ask turtles [
    set size 0.8
    set heading 90
    set speed peloton-speed
    set x-acc 0
    set y-acc 0
    set draft-coefficient fixed-draft-coefficient

    set current-position 0
    set previous-position 0
    set crossings 0
    set initialized? false
  ]

  ask turtles [
    set MSO one-of [
      250  ; Louisa Scarlett
      251  ; K Vandevliet
      283  ; Allie Gunther
      290  ; Maggie Coles-Lyster
      215  ; Katie Cross
      323  ; Krista Ruby
      337  ; Rachel Carey
      215  ; Cristiana Moser
      247  ; Holly Simonson
      262  ; Jess Reynolds
      282  ; Brenna Pauly
      255  ; Alexandra Grant
    ]

    set label MSO
    show MSO
  ]

  reset-ticks
end

;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; Appendix A
;;
;; Sprint times from:
;; http://www.gvva.bc.ca/category/news/results/provincials-results/
;;
;; cyclist  200m sprint time (s)  km/h        speed to power
;; 1        13.138               54.80286193  582   adjusted 479
;; 2        13.854               51.97055002  501   adjusted 412
;; 3        14.000               51.42857143  486   adjusted 400
;; 4        14.088               51.10732538  477   adjusted 393
;; 5        14.36                50.13927577  452   adjusted 372
;; 6        14.587               49.3590183   432   adjusted 356
;; 7        14.658               49.11993451  426   adjusted 351
;; 8        13.343               53.96087836  557   adjusted 458
;; 9        13.981               51.4984622   488   adjusted 402
;; 10       14.588               49.35563477  528   adjusted 435
;; 11       15.402               46.74717569  371   adjusted 305
;; 12       unknown
;; mean                                     481   adjusted 397
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
@#$#@#$#@
GRAPHICS-WINDOW
278
10
12300
533
500
20
12.0
1
10
1
1
1
0
1
1
1
-500
500
-20
20
1
1
1
ticks
30.0

SLIDER
1464
612
1636
645
peloton-size
peloton-size
0
200
12
1
1
NIL
HORIZONTAL

SLIDER
1677
643
1849
676
gradient
gradient
0
1
0
.01
1
NIL
HORIZONTAL

BUTTON
2100
572
2187
605
show PCR
set label precision PCR 2
T
1
T
TURTLE
NIL
NIL
NIL
NIL
1

BUTTON
2096
608
2185
641
show MSO
set label precision MSO 3
NIL
1
T
TURTLE
NIL
NIL
NIL
NIL
1

SLIDER
37
339
209
372
deceleration-factor
deceleration-factor
0
1
0.4
.01
1
NIL
HORIZONTAL

PLOT
2273
852
2700
972
mean PCR
time 
PCR
0.0
10.0
0.0
1.0
true
false
"" ""
PENS
"mean" 1.0 0 -16777216 true "" "plot mean [pcr] of turtles"

BUTTON
2024
570
2087
603
NIL
setup
NIL
1
T
OBSERVER
NIL
NIL
NIL
NIL
1

BUTTON
2024
606
2087
639
NIL
go
T
1
T
OBSERVER
NIL
NIL
NIL
NIL
1

PLOT
2274
733
2701
853
mean power (W)
time 
power
0.0
10.0
100.0
500.0
true
false
"" ""
PENS
"mean" 1.0 0 -16777216 true "" "plot mean [power ] of turtles"

SLIDER
39
298
211
331
in-cone-angle
in-cone-angle
0
360
140
1
1
NIL
HORIZONTAL

SLIDER
40
257
212
290
cohesion-zone
cohesion-zone
0
25
8
1
1
NIL
HORIZONTAL

TEXTBOX
238
557
430
697
\"Deceleration-factor\"\n gives the cyclists a small additional deceleration in speed over and above the speed that decelerates them to threshold (PCR = 1). This reflects the fact that cyclists generally do not slow down to exactly threshold, but will likely slow down to some output below threshold.
11
0.0
1

PLOT
2273
971
2702
1091
peloton stretch
time
length (m)
0.0
10.0
0.0
10.0
true
false
"" ""
PENS
"length (m)" 1.0 0 -16777216 true "" "plot max [xcor] of turtles - min [xcor] of turtles"

PLOT
2274
541
2700
733
cyclist position
time
position 
0.0
10.0
0.0
1.0
true
false
"" ""
PENS
"1" 1.0 0 -2674135 false "" "plot [count-cyclists-ahead / count-all-cyclists] of turtle 1"
"2" 1.0 0 -955883 false "" "plot [count-cyclists-ahead / count-all-cyclists] of turtle 2"
"3" 1.0 0 -6459832 false "" "Plot [count-cyclists-ahead / count-all-cyclists] of turtle 3"
"4" 1.0 0 -10899396 false "" "Plot [count-cyclists-ahead / count-all-cyclists] of turtle 4"
"pen-6" 1.0 0 -13840069 false "" "Plot [count-cyclists-ahead / count-all-cyclists] of turtle 5"
"pen-7" 1.0 0 -14835848 false "" "plot [count-cyclists-ahead / count-all-cyclists] of turtle 6"
"pen-8" 1.0 0 -11221820 false "" "plot [count-cyclists-ahead / count-all-cyclists] of turtle 7"
"pen-9" 1.0 0 -13791810 false "" "plot [count-cyclists-ahead / count-all-cyclists] of turtle 8"
"pen-10" 1.0 0 -13345367 false "" "plot [count-cyclists-ahead / count-all-cyclists] of turtle 9"
"pen-11" 1.0 0 -8630108 false "" "plot [count-cyclists-ahead / count-all-cyclists] of turtle 10"
"pen-12" 1.0 0 -5825686 false "" "plot [count-cyclists-ahead / count-all-cyclists] of turtle 11"

SLIDER
1677
607
1849
640
wind-speed*
wind-speed*
0
15
0
1
1
m/s
HORIZONTAL

SLIDER
35
126
207
159
cross-wind-angle
cross-wind-angle
45
135
90
1
1
NIL
HORIZONTAL

MONITOR
1940
581
1997
626
NIL
ticks
3
1
11

TEXTBOX
1869
644
2019
714
* wind-speed is converted to apparent wind-speed according cross-wind angle [NOTE: crosswind parameters are currently disabled]
11
0.0
1

SLIDER
39
208
211
241
draft-zone
draft-zone
0
10
3
1
1
NIL
HORIZONTAL

TEXTBOX
35
163
185
191
crosswind parameters currently disabled
11
0.0
1

TEXTBOX
57
514
207
710
\"In-cone-angle\" affects peloton width. \n\n\"Cohesion-zone\" equates to the distance (m) in which cyclists attract to each other. It is based on a mean centering algorithm, and may be considered an attractive social force that derives from visual cues.  There is also a separation force that keeps the cyclists from colliding (shown in the code).
11
0.0
1

TEXTBOX
56
396
206
480
Although adjustable, these settings should REMAIN STATIC. The factors to test changing dynamics are the speed, hills, and wind-speed sliders.
11
0.0
1

TEXTBOX
1467
662
1617
774
Currently, you must use 50 or more cyclists in the start set-up. If you try fewer, an error will result. This error is connected to the \"position\" plot, and does not have any connection to the substantive algorithm.
11
0.0
1

SLIDER
1664
751
1836
784
num-clusters
num-clusters
0
10
2
1
1
NIL
HORIZONTAL

SLIDER
1665
822
1837
855
num-centroids
num-centroids
0
10
50
1
1
NIL
HORIZONTAL

PLOT
966
768
1401
927
Braid Complexity
NIL
NIL
0.0
100.0
0.0
4.0
true
false
"" ""
PENS
"default" 1.0 0 -16777216 true "" "if braid-complexity > 0 [plot braid-complexity]"

PLOT
969
598
1405
758
CxP
NIL
NIL
0.0
10.0
0.0
6.0
true
false
"" ""
PENS
"default" 1.0 0 -16777216 true "" "plot mean [PCR] of turtles * braid-complexity"

BUTTON
2078
673
2143
706
speed
set label precision new-speed 2
T
1
T
TURTLE
NIL
NIL
NIL
NIL
1

PLOT
437
549
892
900
RMSE Export
NIL
NIL
0.0
10.0
0.0
10.0
true
true
"" ""
PENS
"PCR" 1.0 0 -8862290 true "" ""
"Normalized Cx" 1.0 0 -2139308 true "" ""
"Normalized CxP" 1.0 0 -8431303 true "" ""
"W" 1.0 0 -14454117 true "" ""
"Rescaled W" 1.0 0 -955883 true "" ""
"Draft Coefficient" 1.0 0 -7500403 true "" ""
"Cx" 1.0 0 -1664597 true "" ""
"CxP" 1.0 0 -6759204 true "" ""

@#$#@#$#@
## WHAT IS IT?

(a general understanding of what the model is trying to show or explain)

## HOW IT WORKS

(what rules the agents use to create the overall behavior of the model)

## HOW TO USE IT

(how to use the model, including a description of each of the items in the Interface tab)

## THINGS TO NOTICE

(suggested things for the user to notice while running the model)

## THINGS TO TRY

(suggested things for the user to try to do (move sliders, switches, etc.) with the model)

## EXTENDING THE MODEL

(suggested things to add or change in the Code tab to make the model more complicated, detailed, accurate, etc.)

## NETLOGO FEATURES

(interesting or unusual features of NetLogo that the model uses, particularly in the Code tab; or where workarounds were needed for missing features)

## RELATED MODELS

(models in the NetLogo Models Library and elsewhere which are of related interest)

## CREDITS AND REFERENCES

(a reference to the model's URL on the web if it has one, as well as any other necessary credits, citations, and links)
@#$#@#$#@
default
true
0
Polygon -7500403 true true 150 5 40 250 150 205 260 250

airplane
true
0
Polygon -7500403 true true 150 0 135 15 120 60 120 105 15 165 15 195 120 180 135 240 105 270 120 285 150 270 180 285 210 270 165 240 180 180 285 195 285 165 180 105 180 60 165 15

arrow
true
0
Polygon -7500403 true true 150 0 0 150 105 150 105 293 195 293 195 150 300 150

box
false
0
Polygon -7500403 true true 150 285 285 225 285 75 150 135
Polygon -7500403 true true 150 135 15 75 150 15 285 75
Polygon -7500403 true true 15 75 15 225 150 285 150 135
Line -16777216 false 150 285 150 135
Line -16777216 false 150 135 15 75
Line -16777216 false 150 135 285 75

bug
true
0
Circle -7500403 true true 96 182 108
Circle -7500403 true true 110 127 80
Circle -7500403 true true 110 75 80
Line -7500403 true 150 100 80 30
Line -7500403 true 150 100 220 30

butterfly
true
0
Polygon -7500403 true true 150 165 209 199 225 225 225 255 195 270 165 255 150 240
Polygon -7500403 true true 150 165 89 198 75 225 75 255 105 270 135 255 150 240
Polygon -7500403 true true 139 148 100 105 55 90 25 90 10 105 10 135 25 180 40 195 85 194 139 163
Polygon -7500403 true true 162 150 200 105 245 90 275 90 290 105 290 135 275 180 260 195 215 195 162 165
Polygon -16777216 true false 150 255 135 225 120 150 135 120 150 105 165 120 180 150 165 225
Circle -16777216 true false 135 90 30
Line -16777216 false 150 105 195 60
Line -16777216 false 150 105 105 60

car
false
0
Polygon -7500403 true true 300 180 279 164 261 144 240 135 226 132 213 106 203 84 185 63 159 50 135 50 75 60 0 150 0 165 0 225 300 225 300 180
Circle -16777216 true false 180 180 90
Circle -16777216 true false 30 180 90
Polygon -16777216 true false 162 80 132 78 134 135 209 135 194 105 189 96 180 89
Circle -7500403 true true 47 195 58
Circle -7500403 true true 195 195 58

circle
false
0
Circle -7500403 true true 0 0 300

circle 2
false
0
Circle -7500403 true true 0 0 300
Circle -16777216 true false 30 30 240

cow
false
0
Polygon -7500403 true true 200 193 197 249 179 249 177 196 166 187 140 189 93 191 78 179 72 211 49 209 48 181 37 149 25 120 25 89 45 72 103 84 179 75 198 76 252 64 272 81 293 103 285 121 255 121 242 118 224 167
Polygon -7500403 true true 73 210 86 251 62 249 48 208
Polygon -7500403 true true 25 114 16 195 9 204 23 213 25 200 39 123

cylinder
false
0
Circle -7500403 true true 0 0 300

dot
false
0
Circle -7500403 true true 90 90 120

face happy
false
0
Circle -7500403 true true 8 8 285
Circle -16777216 true false 60 75 60
Circle -16777216 true false 180 75 60
Polygon -16777216 true false 150 255 90 239 62 213 47 191 67 179 90 203 109 218 150 225 192 218 210 203 227 181 251 194 236 217 212 240

face neutral
false
0
Circle -7500403 true true 8 7 285
Circle -16777216 true false 60 75 60
Circle -16777216 true false 180 75 60
Rectangle -16777216 true false 60 195 240 225

face sad
false
0
Circle -7500403 true true 8 8 285
Circle -16777216 true false 60 75 60
Circle -16777216 true false 180 75 60
Polygon -16777216 true false 150 168 90 184 62 210 47 232 67 244 90 220 109 205 150 198 192 205 210 220 227 242 251 229 236 206 212 183

fish
false
0
Polygon -1 true false 44 131 21 87 15 86 0 120 15 150 0 180 13 214 20 212 45 166
Polygon -1 true false 135 195 119 235 95 218 76 210 46 204 60 165
Polygon -1 true false 75 45 83 77 71 103 86 114 166 78 135 60
Polygon -7500403 true true 30 136 151 77 226 81 280 119 292 146 292 160 287 170 270 195 195 210 151 212 30 166
Circle -16777216 true false 215 106 30

flag
false
0
Rectangle -7500403 true true 60 15 75 300
Polygon -7500403 true true 90 150 270 90 90 30
Line -7500403 true 75 135 90 135
Line -7500403 true 75 45 90 45

flower
false
0
Polygon -10899396 true false 135 120 165 165 180 210 180 240 150 300 165 300 195 240 195 195 165 135
Circle -7500403 true true 85 132 38
Circle -7500403 true true 130 147 38
Circle -7500403 true true 192 85 38
Circle -7500403 true true 85 40 38
Circle -7500403 true true 177 40 38
Circle -7500403 true true 177 132 38
Circle -7500403 true true 70 85 38
Circle -7500403 true true 130 25 38
Circle -7500403 true true 96 51 108
Circle -16777216 true false 113 68 74
Polygon -10899396 true false 189 233 219 188 249 173 279 188 234 218
Polygon -10899396 true false 180 255 150 210 105 210 75 240 135 240

house
false
0
Rectangle -7500403 true true 45 120 255 285
Rectangle -16777216 true false 120 210 180 285
Polygon -7500403 true true 15 120 150 15 285 120
Line -16777216 false 30 120 270 120

leaf
false
0
Polygon -7500403 true true 150 210 135 195 120 210 60 210 30 195 60 180 60 165 15 135 30 120 15 105 40 104 45 90 60 90 90 105 105 120 120 120 105 60 120 60 135 30 150 15 165 30 180 60 195 60 180 120 195 120 210 105 240 90 255 90 263 104 285 105 270 120 285 135 240 165 240 180 270 195 240 210 180 210 165 195
Polygon -7500403 true true 135 195 135 240 120 255 105 255 105 285 135 285 165 240 165 195

line
true
0
Line -7500403 true 150 0 150 300

line half
true
0
Line -7500403 true 150 0 150 150

pentagon
false
0
Polygon -7500403 true true 150 15 15 120 60 285 240 285 285 120

person
false
0
Circle -7500403 true true 110 5 80
Polygon -7500403 true true 105 90 120 195 90 285 105 300 135 300 150 225 165 300 195 300 210 285 180 195 195 90
Rectangle -7500403 true true 127 79 172 94
Polygon -7500403 true true 195 90 240 150 225 180 165 105
Polygon -7500403 true true 105 90 60 150 75 180 135 105

plant
false
0
Rectangle -7500403 true true 135 90 165 300
Polygon -7500403 true true 135 255 90 210 45 195 75 255 135 285
Polygon -7500403 true true 165 255 210 210 255 195 225 255 165 285
Polygon -7500403 true true 135 180 90 135 45 120 75 180 135 210
Polygon -7500403 true true 165 180 165 210 225 180 255 120 210 135
Polygon -7500403 true true 135 105 90 60 45 45 75 105 135 135
Polygon -7500403 true true 165 105 165 135 225 105 255 45 210 60
Polygon -7500403 true true 135 90 120 45 150 15 180 45 165 90

sheep
false
15
Circle -1 true true 203 65 88
Circle -1 true true 70 65 162
Circle -1 true true 150 105 120
Polygon -7500403 true false 218 120 240 165 255 165 278 120
Circle -7500403 true false 214 72 67
Rectangle -1 true true 164 223 179 298
Polygon -1 true true 45 285 30 285 30 240 15 195 45 210
Circle -1 true true 3 83 150
Rectangle -1 true true 65 221 80 296
Polygon -1 true true 195 285 210 285 210 240 240 210 195 210
Polygon -7500403 true false 276 85 285 105 302 99 294 83
Polygon -7500403 true false 219 85 210 105 193 99 201 83

square
false
0
Rectangle -7500403 true true 30 30 270 270

square 2
false
0
Rectangle -7500403 true true 30 30 270 270
Rectangle -16777216 true false 60 60 240 240

star
false
0
Polygon -7500403 true true 151 1 185 108 298 108 207 175 242 282 151 216 59 282 94 175 3 108 116 108

target
false
0
Circle -7500403 true true 0 0 300
Circle -16777216 true false 30 30 240
Circle -7500403 true true 60 60 180
Circle -16777216 true false 90 90 120
Circle -7500403 true true 120 120 60

tree
false
0
Circle -7500403 true true 118 3 94
Rectangle -6459832 true false 120 195 180 300
Circle -7500403 true true 65 21 108
Circle -7500403 true true 116 41 127
Circle -7500403 true true 45 90 120
Circle -7500403 true true 104 74 152

triangle
false
0
Polygon -7500403 true true 150 30 15 255 285 255

triangle 2
false
0
Polygon -7500403 true true 150 30 15 255 285 255
Polygon -16777216 true false 151 99 225 223 75 224

truck
false
0
Rectangle -7500403 true true 4 45 195 187
Polygon -7500403 true true 296 193 296 150 259 134 244 104 208 104 207 194
Rectangle -1 true false 195 60 195 105
Polygon -16777216 true false 238 112 252 141 219 141 218 112
Circle -16777216 true false 234 174 42
Rectangle -7500403 true true 181 185 214 194
Circle -16777216 true false 144 174 42
Circle -16777216 true false 24 174 42
Circle -7500403 false true 24 174 42
Circle -7500403 false true 144 174 42
Circle -7500403 false true 234 174 42

turtle
true
0
Polygon -10899396 true false 215 204 240 233 246 254 228 266 215 252 193 210
Polygon -10899396 true false 195 90 225 75 245 75 260 89 269 108 261 124 240 105 225 105 210 105
Polygon -10899396 true false 105 90 75 75 55 75 40 89 31 108 39 124 60 105 75 105 90 105
Polygon -10899396 true false 132 85 134 64 107 51 108 17 150 2 192 18 192 52 169 65 172 87
Polygon -10899396 true false 85 204 60 233 54 254 72 266 85 252 107 210
Polygon -7500403 true true 119 75 179 75 209 101 224 135 220 225 175 261 128 261 81 224 74 135 88 99

wheel
false
0
Circle -7500403 true true 3 3 294
Circle -16777216 true false 30 30 240
Line -7500403 true 150 285 150 15
Line -7500403 true 15 150 285 150
Circle -7500403 true true 120 120 60
Line -7500403 true 216 40 79 269
Line -7500403 true 40 84 269 221
Line -7500403 true 40 216 269 79
Line -7500403 true 84 40 221 269

wolf
false
0
Polygon -16777216 true false 253 133 245 131 245 133
Polygon -7500403 true true 2 194 13 197 30 191 38 193 38 205 20 226 20 257 27 265 38 266 40 260 31 253 31 230 60 206 68 198 75 209 66 228 65 243 82 261 84 268 100 267 103 261 77 239 79 231 100 207 98 196 119 201 143 202 160 195 166 210 172 213 173 238 167 251 160 248 154 265 169 264 178 247 186 240 198 260 200 271 217 271 219 262 207 258 195 230 192 198 210 184 227 164 242 144 259 145 284 151 277 141 293 140 299 134 297 127 273 119 270 105
Polygon -7500403 true true -1 195 14 180 36 166 40 153 53 140 82 131 134 133 159 126 188 115 227 108 236 102 238 98 268 86 269 92 281 87 269 103 269 113

x
false
0
Polygon -7500403 true true 270 75 225 30 30 225 75 270
Polygon -7500403 true true 30 75 75 30 270 225 225 270

@#$#@#$#@
NetLogo 5.1.0
@#$#@#$#@
@#$#@#$#@
@#$#@#$#@
<experiments>
  <experiment name="experiment2" repetitions="1" runMetricsEveryStep="true">
    <setup>;precision pcr 3
;precision xcor 3
;precision ycor 3

setup</setup>
    <go>repeat 5 [go]</go>
    <timeLimit steps="100"/>
    <metric>;mean [pcr] of turtles</metric>
    <metric>show [pcr] of turtles</metric>
    <metric>show [xcor] of turtles</metric>
    <metric>show [ycor] of turtles</metric>
    <metric>;mean [xcor] of turtles</metric>
    <metric>;list [mso] of turtles</metric>
    <enumeratedValueSet variable="deceleration-factor">
      <value value="0.3"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="peloton-size">
      <value value="61"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="gradient">
      <value value="0"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="separating-force-zone">
      <value value="2"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="in-cone-angle">
      <value value="25"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="peloton-speed">
      <value value="11"/>
    </enumeratedValueSet>
  </experiment>
  <experiment name="experiment3" repetitions="1" runMetricsEveryStep="true">
    <setup>setup</setup>
    <go>go</go>
    <metric>count turtles</metric>
    <enumeratedValueSet variable="deceleration-factor">
      <value value="0.3"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="peloton-size">
      <value value="61"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="gradient">
      <value value="0"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="separating-force-zone">
      <value value="2"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="in-cone-angle">
      <value value="25"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="peloton-speed">
      <value value="11.52"/>
    </enumeratedValueSet>
  </experiment>
  <experiment name="experiment" repetitions="1" runMetricsEveryStep="true">
    <setup>setup</setup>
    <go>go</go>
    <metric>mean [pcr] of turtles</metric>
    <metric>;count turtles</metric>
    <enumeratedValueSet variable="deceleration-factor">
      <value value="0"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="cohesion-zone">
      <value value="5"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="gradient">
      <value value="0"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="peloton-size">
      <value value="50"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="in-cone-angle">
      <value value="140"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="wind-speed*">
      <value value="4"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="draft-zone">
      <value value="3"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="peloton-speed">
      <value value="7.77"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="cross-wind-angle">
      <value value="90"/>
    </enumeratedValueSet>
  </experiment>
  <experiment name="12 scratch 0%" repetitions="25" runMetricsEveryStep="true">
    <setup>setup</setup>
    <go>go</go>
    <timeLimit steps="630"/>
    <metric>ticks</metric>
    <metric>mean [pcr] of turtles</metric>
    <metric>total-positional-changes</metric>
    <metric>rescaled-w</metric>
    <metric>braid-complexity</metric>
    <metric>normalized-braid-complexity</metric>
    <metric>cxp</metric>
    <metric>normalized-cxp</metric>
    <metric>w-rescaling-factor</metric>
    <metric>mean [draft-coefficient] of turtles</metric>
    <enumeratedValueSet variable="cohesion-zone">
      <value value="8"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="peloton-size">
      <value value="12"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="draft-zone">
      <value value="3"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="wind-speed*">
      <value value="0"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="gradient">
      <value value="0"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="num-clusters">
      <value value="2"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="cross-wind-angle">
      <value value="90"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="num-centroids">
      <value value="50"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="in-cone-angle">
      <value value="140"/>
    </enumeratedValueSet>
    <enumeratedValueSet variable="deceleration-factor">
      <value value="0.4"/>
    </enumeratedValueSet>
  </experiment>
</experiments>
@#$#@#$#@
@#$#@#$#@
default
0.0
-0.2 0 0.0 1.0
0.0 1 1.0 0.0
0.2 0 0.0 1.0
link direction
true
0
Line -7500403 true 150 150 90 180
Line -7500403 true 150 150 210 180

@#$#@#$#@
0
@#$#@#$#@
