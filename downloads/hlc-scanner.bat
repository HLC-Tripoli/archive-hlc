<# :
@echo off
title HLC Windows Scanner Bridge (Port 17920)
echo Starting HLC Electronic Archive WIA Scanner Bridge on http://127.0.0.1:17920 ...
echo Keep this window open while scanning documents in your browser.
powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-Expression ([System.IO.File]::ReadAllText('%~f0', [System.Text.Encoding]::UTF8))"
if errorlevel 1 pause
exit /b
#>

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$Port = 17920
$Prefix = "http://127.0.0.1:$Port/"
$FormatJpeg = '{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}'

function Set-WiaProp($props, [int]$propId, $val) {
  try {
    foreach ($p in $props) {
      if ($p.PropertyID -eq $propId) {
        $p.Value = $val
        return
      }
    }
  } catch {}
}

function Convert-WiaImageToJpegBase64($imgFile) {
  $bytes = [byte[]]$imgFile.FileData.BinaryData
  $msIn = New-Object System.IO.MemoryStream(,$bytes)
  $img = [System.Drawing.Image]::FromStream($msIn)
  $msOut = New-Object System.IO.MemoryStream
  try {
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
    $encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]88)
    if ($codec) {
      $img.Save($msOut, $codec, $encParams)
    } else {
      $img.Save($msOut, [System.Drawing.Imaging.ImageFormat]::Jpeg)
    }
    return [Convert]::ToBase64String($msOut.ToArray())
  } finally {
    $img.Dispose()
    $msIn.Dispose()
    $msOut.Dispose()
  }
}

function Send-JsonResponse($ctx, [int]$statusCode, $obj) {
  $res = $ctx.Response
  $res.StatusCode = $statusCode
  $res.Headers['Access-Control-Allow-Origin'] = '*'
  $res.Headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
  $res.Headers['Access-Control-Allow-Headers'] = 'Content-Type'
  $res.Headers['Access-Control-Allow-Private-Network'] = 'true'
  $res.ContentType = 'application/json; charset=utf-8'
  $json = $obj | ConvertTo-Json -Depth 6 -Compress
  $buf = [System.Text.Encoding]::UTF8.GetBytes($json)
  $res.ContentLength64 = $buf.Length
  $res.OutputStream.Write($buf, 0, $buf.Length)
  $res.OutputStream.Close()
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($Prefix)
$listener.Start()
Write-Host "HLC WIA Scanner Bridge ready at $Prefix" -ForegroundColor Green

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    try {
      if ($req.HttpMethod -eq 'OPTIONS') {
        $ctx.Response.StatusCode = 204
        $ctx.Response.Headers['Access-Control-Allow-Origin'] = '*'
        $ctx.Response.Headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
        $ctx.Response.Headers['Access-Control-Allow-Headers'] = 'Content-Type'
        $ctx.Response.Headers['Access-Control-Allow-Private-Network'] = 'true'
        $ctx.Response.Close()
        continue
      }

      $path = $req.Url.AbsolutePath.TrimEnd('/')
      if ($req.HttpMethod -eq 'GET' -and ($path -eq '' -or $path -eq '/health')) {
        Send-JsonResponse $ctx 200 @{ ok = $true; service = 'hlc-wia-bridge'; version = '1.0' }
        continue
      }

      if ($req.HttpMethod -eq 'GET' -and $path -eq '/scanners') {
        $dm = New-Object -ComObject WIA.DeviceManager
        $list = @()
        foreach ($info in $dm.DeviceInfos) {
          if ($info.Type -eq 1) {
            $name = ''
            try { $name = $info.Properties['Name'].Value } catch { $name = $info.DeviceID }
            $list += @{ id = $info.DeviceID; name = [string]$name }
          }
        }
        Send-JsonResponse $ctx 200 @{ scanners = $list }
        continue
      }

      if ($req.HttpMethod -eq 'POST' -and $path -eq '/scan') {
        $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
        $rawBody = $reader.ReadToEnd()
        $body = if ($rawBody) { $rawBody | ConvertFrom-Json } else { @{} }

        $dpi = if ($body.dpi) { [int]$body.dpi } else { 200 }
        $colorMode = if ($body.colorMode) { [string]$body.colorMode } else { 'color' }
        $intent = switch ($colorMode) { 'gray' { 2 } 'bw' { 4 } default { 1 } }
        $useFeeder = [bool]$body.feeder

        $dm = New-Object -ComObject WIA.DeviceManager
        $targetInfo = $null
        foreach ($info in $dm.DeviceInfos) {
          if ($info.Type -eq 1) {
            if (-not $body.deviceId -or $info.DeviceID -eq $body.deviceId) {
              $targetInfo = $info
              break
            }
          }
        }
        if (-not $targetInfo) {
          Send-JsonResponse $ctx 404 @{ ok = $false; error = 'No WIA scanner detected on this Windows PC.' }
          continue
        }

        $device = $targetInfo.Connect()
        if ($useFeeder) { Set-WiaProp $device.Properties 3088 1 }
        $item = $device.Items[1]
        Set-WiaProp $item.Properties 6146 $intent
        Set-WiaProp $item.Properties 6147 $dpi
        Set-WiaProp $item.Properties 6148 $dpi

        $pages = @()
        $maxPages = if ($useFeeder) { 50 } else { 1 }
        for ($i = 0; $i -lt $maxPages; $i++) {
          try {
            $imgFile = $item.Transfer($FormatJpeg)
            $b64 = Convert-WiaImageToJpegBase64 $imgFile
            $pages += @{ mimeType = 'image/jpeg'; base64 = $b64 }
          } catch {
            if ($i -gt 0) { break }
            throw
          }
        }

        Send-JsonResponse $ctx 200 @{ ok = $true; pages = $pages }
        continue
      }

      Send-JsonResponse $ctx 404 @{ ok = $false; error = 'Not found' }
    } catch {
      Send-JsonResponse $ctx 500 @{ ok = $false; error = $_.Exception.Message }
    }
  }
} finally {
  $listener.Stop()
}
